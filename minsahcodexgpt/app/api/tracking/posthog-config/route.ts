import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const rawKey = (
    process.env.POSTHOG_KEY ||
    process.env.NEXT_PUBLIC_POSTHOG_KEY ||
    ''
  ).trim();

  // Only public project tokens (phc_) may ever be exposed to browsers; never phx_/phs_.
  const key = rawKey.startsWith('phc_') ? rawKey : '';

  const rawDirectHost = (
    process.env.POSTHOG_HOST ||
    process.env.NEXT_PUBLIC_POSTHOG_HOST ||
    'https://us.i.posthog.com'
  )
    .trim()
    .replace(/\/$/, '');

  const isEu = /eu\.i\.posthog\.com|eu\.posthog\.com/i.test(rawDirectHost);
  const uiHost = isEu ? 'https://eu.posthog.com' : 'https://us.posthog.com';
  const disableProxy = process.env.NEXT_PUBLIC_POSTHOG_DISABLE_PROXY === 'true';
  const proxyPath =
    (process.env.NEXT_PUBLIC_POSTHOG_PROXY_PATH || '/ingest').trim().replace(/\/$/, '') ||
    '/ingest';
  const host = disableProxy ? rawDirectHost : proxyPath;

  const enabled =
    process.env.NEXT_PUBLIC_POSTHOG_ENABLED !== 'false' && Boolean(key);

  const replayEnabled =
    enabled && process.env.NEXT_PUBLIC_POSTHOG_REPLAY_ENABLED !== 'false';

  return NextResponse.json(
    {
      enabled,
      key: enabled ? key : '',
      host: enabled ? host : '',
      uiHost: enabled ? uiHost : '',
      replayEnabled,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
