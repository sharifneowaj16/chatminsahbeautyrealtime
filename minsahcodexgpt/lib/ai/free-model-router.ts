import 'server-only';

import { cacheGet, cacheSet, redis, withRedisLock } from '@/lib/cache/redis';

const ROUTER_STATE_KEY = 'gemini:router:v1:state';
const DISCOVERED_MODELS_KEY = 'gemini:router:v1:discovered';
const REPROBE_COOLDOWN_KEY = 'gemini:router:v1:reprobe-cd';

const ROUTER_STATE_TTL_SEC = 3600; // Re-benchmark every 1 hour
const DISCOVERY_TTL_SEC = 6 * 3600;
const REPROBE_COOLDOWN_SEC = 300; // Max 1 error-triggered re-benchmark every 5 min
const USAGE_HASH_TTL_SEC = 48 * 3600;

export const DEFAULT_FREE_MODEL_POOL = [
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-3-flash-preview',
  'gemma-4-31b-it',
  'gemma-4-26b-a4b-it',
] as const;

export interface ModelProbeEntry {
  model: string;
  status: 'ok' | 'overloaded' | 'quota' | 'not_found' | 'error';
  httpStatus: number;
  latencyMs: number;
}

export interface FreeModelRouterState {
  updatedAt: string;
  reason: string;
  activeModel: string | null;
  activeLatencyMs: number | null;
  models: ModelProbeEntry[];
}

export function getPacificDateKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function getUsageRedisKey(dateKey = getPacificDateKey()): string {
  return `gemini:usage:v1:pt:${dateKey}`;
}

export async function recordGeminiUsage(params: {
  model: string;
  ok: boolean;
  httpStatus: number;
  inputTokens?: number;
  outputTokens?: number;
}): Promise<void> {
  if (!redis) return;
  try {
    const key = getUsageRedisKey();
    const safeModel = params.model.replace(/[^a-zA-Z0-9._-]/g, '_');
    const inTok = Math.max(0, Math.floor(params.inputTokens ?? 0));
    const outTok = Math.max(0, Math.floor(params.outputTokens ?? 0));

    const multi = redis.multi();
    multi.hincrby(key, 'total:req', 1);
    multi.hincrby(key, `m:${safeModel}:req`, 1);

    if (params.ok) {
      multi.hincrby(key, 'total:ok', 1);
      multi.hincrby(key, `m:${safeModel}:ok`, 1);
    } else if (params.httpStatus === 429) {
      multi.hincrby(key, 'total:err429', 1);
      multi.hincrby(key, `m:${safeModel}:err429`, 1);
    } else if (params.httpStatus === 503) {
      multi.hincrby(key, 'total:err503', 1);
      multi.hincrby(key, `m:${safeModel}:err503`, 1);
    } else {
      multi.hincrby(key, 'total:errOther', 1);
    }

    if (inTok > 0) {
      multi.hincrby(key, 'total:in_tok', inTok);
      multi.hincrby(key, `m:${safeModel}:in_tok`, inTok);
    }
    if (outTok > 0) {
      multi.hincrby(key, 'total:out_tok', outTok);
      multi.hincrby(key, `m:${safeModel}:out_tok`, outTok);
    }
    multi.expire(key, USAGE_HASH_TTL_SEC);
    await multi.exec();
  } catch {
    // Never block order processing on usage metrics
  }
}

async function discoverCandidateModels(apiKey: string): Promise<string[]> {
  const configured = (process.env.GEMINI_ADDRESS_MODEL || '').trim();
  const cached = await cacheGet<string[]>(DISCOVERED_MODELS_KEY);
  if (cached && cached.length > 0) {
    return Array.from(new Set([configured, ...cached].filter(Boolean)));
  }

  const discovered: string[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': apiKey },
      signal: controller.signal,
    });
    if (res.ok) {
      const json = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      for (const m of json.models || []) {
        if (!(m.supportedGenerationMethods || []).includes('generateContent')) continue;
        const name = String(m.name || '').replace(/^models\//, '').trim();
        if (!name) continue;
        if (!/(flash|gemma)/i.test(name)) continue;
        if (/(tts|image|audio|vision|robotics|computer-use|deep-research|embedding|nano-banana|pro|2\.5|2\.0|1\.5|1\.0)/i.test(name)) {
          continue;
        }
        discovered.push(name);
      }
    }
  } catch {
    // Fallback to static pool
  } finally {
    clearTimeout(timer);
  }

  const merged = Array.from(
    new Set([configured, ...DEFAULT_FREE_MODEL_POOL, ...discovered].filter(Boolean))
  ).slice(0, 10);

  await cacheSet(DISCOVERED_MODELS_KEY, merged, DISCOVERY_TTL_SEC);
  return merged;
}

async function probeSingleModel(apiKey: string, model: string): Promise<ModelProbeEntry> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16_000);
  const t0 = Date.now();
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'OK' }] }],
          generationConfig: { maxOutputTokens: 6, temperature: 0 },
        }),
        signal: controller.signal,
      }
    );
    const latencyMs = Date.now() - t0;
    const data = res.ok
      ? ((await res.json().catch(() => ({}))) as {
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        })
      : null;

    void recordGeminiUsage({
      model,
      ok: res.ok,
      httpStatus: res.status,
      inputTokens: data?.usageMetadata?.promptTokenCount,
      outputTokens: data?.usageMetadata?.candidatesTokenCount,
    });

    if (res.ok) return { model, status: 'ok', httpStatus: 200, latencyMs };
    if (res.status === 503) return { model, status: 'overloaded', httpStatus: 503, latencyMs };
    if (res.status === 429) return { model, status: 'quota', httpStatus: 429, latencyMs };
    if (res.status === 404) return { model, status: 'not_found', httpStatus: 404, latencyMs };
    return { model, status: 'error', httpStatus: res.status, latencyMs };
  } catch {
    const latencyMs = Date.now() - t0;
    void recordGeminiUsage({ model, ok: false, httpStatus: 0 });
    return { model, status: 'error', httpStatus: 0, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Benchmarks all candidate free models in parallel and caches them sorted by lowest latency.
 * Protected by Redis lock + 5-min cooldown on error-triggered reprobes.
 */
export async function refreshFreeModelRouter(
  apiKey: string,
  reason: 'hourly' | 'cold_start' | 'error_or_spike'
): Promise<FreeModelRouterState | null> {
  if (reason === 'error_or_spike') {
    const coolingDown = await cacheGet<boolean>(REPROBE_COOLDOWN_KEY);
    if (coolingDown) return null;
    await cacheSet(REPROBE_COOLDOWN_KEY, true, REPROBE_COOLDOWN_SEC);
  }

  const lock = await withRedisLock('gemini:router:benchmark', 30_000, async () => {
    const candidates = await discoverCandidateModels(apiKey);
    const settled = await Promise.all(candidates.map((m) => probeSingleModel(apiKey, m)));

    const working = settled
      .filter((entry) => entry.status === 'ok')
      .sort((a, b) => a.latencyMs - b.latencyMs);
    const nonWorking = settled.filter((entry) => entry.status !== 'ok');

    const state: FreeModelRouterState = {
      updatedAt: new Date().toISOString(),
      reason,
      activeModel: working[0]?.model ?? null,
      activeLatencyMs: working[0]?.latencyMs ?? null,
      models: [...working, ...nonWorking],
    };

    await cacheSet(ROUTER_STATE_KEY, state, ROUTER_STATE_TTL_SEC);
    if (state.activeModel) {
      console.log(
        `[GeminiRouter] Active #1 free model set to ${state.activeModel} (${state.activeLatencyMs}ms, reason=${reason})`
      );
    }
    return state;
  });

  return lock.acquired ? lock.value : null;
}

function parseJsonLoose(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

/**
 * Calls the lowest-latency active free model from Redis; automatically falls back
 * across remaining free models on 503/429/timeout and triggers a background re-benchmark.
 */
export async function callFreeGeminiJson(params: {
  apiKey: string;
  prompt: string;
  perModelTimeoutMs?: number;
}): Promise<{ data: Record<string, unknown>; model: string; latencyMs: number } | null> {
  const { apiKey, prompt } = params;
  const perModelTimeoutMs = params.perModelTimeoutMs ?? 12_000;
  const configured = (process.env.GEMINI_ADDRESS_MODEL || '').trim();

  const cachedState = await cacheGet<FreeModelRouterState>(ROUTER_STATE_KEY);
  let orderedModels: string[] = [];

  if (cachedState && cachedState.models.length > 0) {
    const okModels = cachedState.models.filter((m) => m.status === 'ok').map((m) => m.model);
    const retryable = cachedState.models
      .filter((m) => m.status === 'overloaded' || m.status === 'error')
      .map((m) => m.model);
    orderedModels = Array.from(new Set([...okModels, ...retryable, configured, ...DEFAULT_FREE_MODEL_POOL].filter(Boolean)));
  } else {
    orderedModels = Array.from(new Set([configured, ...DEFAULT_FREE_MODEL_POOL].filter(Boolean)));
    void refreshFreeModelRouter(apiKey, 'cold_start');
  }

  let sawFailure = false;
  const candidatesToTry = orderedModels.slice(0, 5);

  for (const model of candidatesToTry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), perModelTimeoutMs);
    const t0 = Date.now();
    try {
      const isGemma = /^gemma-/i.test(model);
      const generationConfig: Record<string, unknown> = { temperature: 0 };
      if (!isGemma) {
        generationConfig.responseMimeType = 'application/json';
      }

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig,
          }),
          signal: controller.signal,
        }
      );

      const latencyMs = Date.now() - t0;

      if (!res.ok) {
        sawFailure = true;
        const errText = await res.text().catch(() => '');
        void recordGeminiUsage({ model, ok: false, httpStatus: res.status });
        console.warn(`[GeminiRouter] ${model} HTTP ${res.status} (${latencyMs}ms): ${errText.slice(0, 140)}`);
        continue;
      }

      const payload = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };

      void recordGeminiUsage({
        model,
        ok: true,
        httpStatus: 200,
        inputTokens: payload.usageMetadata?.promptTokenCount,
        outputTokens: payload.usageMetadata?.candidatesTokenCount,
      });

      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!rawText) continue;

      const parsed = parseJsonLoose(rawText);
      if (parsed) {
        if (sawFailure) {
          void refreshFreeModelRouter(apiKey, 'error_or_spike');
        }
        return { data: parsed, model, latencyMs };
      }
    } catch (err) {
      sawFailure = true;
      void recordGeminiUsage({ model, ok: false, httpStatus: 0 });
      console.warn(
        `[GeminiRouter] ${model} failed/timed out:`,
        err instanceof Error ? err.message : err
      );
    } finally {
      clearTimeout(timer);
    }
  }

  if (sawFailure) {
    void refreshFreeModelRouter(apiKey, 'error_or_spike');
  }
  return null;
}
