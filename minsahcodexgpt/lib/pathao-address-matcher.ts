import 'server-only';

import crypto from 'node:crypto';
import prisma from '@/lib/prisma';
import { cacheGet, cacheSet, checkRateLimit } from '@/lib/cache/redis';
import {
  fetchPathaoAreas,
  fetchPathaoCities,
  fetchPathaoZones,
  type PathaoArea,
  type PathaoCity,
  type PathaoZone,
} from '@/lib/pathao-locations';

const PATHAO_CITIES_CACHE_KEY = 'pathao:v1:cities';
const PATHAO_LIST_TTL_SECONDS = 60 * 60 * 12; // 12h (matches /api/shipping/pathao/*)
const MATCH_CACHE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const GEMINI_MINUTE_LIMIT = 10;
const GEMINI_DAILY_LIMIT = 1200;

export type PathaoMatchConfidence = 'HIGH' | 'MEDIUM' | 'LOW';
export type PathaoMatchSource = 'redis_cache' | 'keyword_matcher' | 'gemini_fallback' | 'none';

export interface PathaoAddressMatchResult {
  matched: boolean;
  confidence: PathaoMatchConfidence;
  source: PathaoMatchSource;
  cityId: number | null;
  cityName: string | null;
  zoneId: number | null;
  zoneName: string | null;
  areaId: number | null;
  areaName: string | null;
  zoneMismatch: boolean;
  mismatchNote: string | null;
}

const BN_DIGIT_MAP: Record<string, string> = {
  '\u09E6': '0',
  '\u09E7': '1',
  '\u09E8': '2',
  '\u09E9': '3',
  '\u09EA': '4',
  '\u09EB': '5',
  '\u09EC': '6',
  '\u09ED': '7',
  '\u09EE': '8',
  '\u09EF': '9',
};

const BANGLA_AND_SPELLING_ALIASES: Array<[RegExp, string]> = [
  // Major districts / divisions
  [/ঢাকা/g, ' dhaka '],
  [/চট্টগ্রাম|চট্রগ্রাম|চিটাগং|chittagong|\bctg\b/gi, ' chattogram '],
  [/সিলেট/g, ' sylhet '],
  [/রাজশাহী|রাজশাহি/g, ' rajshahi '],
  [/খুলনা/g, ' khulna '],
  [/বরিশাল|barisal/gi, ' barishal '],
  [/রংপুর/g, ' rangpur '],
  [/ময়মনসিংহ|ময়মনসিংহ/g, ' mymensingh '],
  [/কুমিল্লা|comilla/gi, ' cumilla '],
  [/বগুড়া|বগুড়া|bogra/gi, ' bogura '],
  [/গাজীপুর|গাজিপুর/g, ' gazipur '],
  [/নারায়ণগঞ্জ|নারায়ণগঞ্জ|নারায়নগঞ্জ/g, ' narayanganj '],
  [/কক্সবাজার|cox'?s\s*bazar/gi, ' coxs bazar '],
  [/যশোর|jessore/gi, ' jashore '],
  [/দিনাজপুর/g, ' dinajpur '],
  [/কুষ্টিয়া|কুষ্টিয়া/g, ' kushtia '],
  [/টাঙ্গাইল|টাংগাইল/g, ' tangail '],
  [/নোয়াখালী|নোয়াখালী|নোয়াখালি/g, ' noakhali '],
  [/ফেনী|ফেনি/g, ' feni '],
  [/নরসিংদী|নরসিংদি/g, ' narsingdi '],
  [/পাবনা/g, ' pabna '],
  [/ফরিদপুর/g, ' faridpur '],
  [/ব্রাহ্মণবাড়িয়া|ব্রাহ্মণবাড়িয়া/g, ' brahmanbaria '],
  [/চাঁদপুর|চাদপুর/g, ' chandpur '],
  [/সিরাজগঞ্জ/g, ' sirajganj '],
  [/সাতক্ষীরা|সাতক্ষিরা/g, ' satkhira '],
  [/পটুয়াখালী|পটুয়াখালী/g, ' patuakhali '],
  [/মুন্সিগঞ্জ|মুন্সীগঞ্জ/g, ' munshiganj '],
  [/মানিকগঞ্জ/g, ' manikganj '],
  [/জামালপুর/g, ' jamalpur '],
  [/কিশোরগঞ্জ/g, ' kishoreganj '],
  [/হবিগঞ্জ/g, ' habiganj '],
  [/মৌলভীবাজার/g, ' moulvibazar '],
  [/সুনামগঞ্জ/g, ' sunamganj '],
  [/নাটোর/g, ' natore '],
  [/নওগাঁ|নওগা/g, ' naogaon '],
  [/চাঁপাইনবাবগঞ্জ/g, ' chapainawabganj '],
  [/ঠাকুরগাঁও|ঠাকুরগাও/g, ' thakurgaon '],
  [/পঞ্চগড়|পঞ্চগড়/g, ' panchagarh '],
  [/নীলফামারী|নিলফামারি/g, ' nilphamari '],
  [/লালমনিরহাট/g, ' lalmonirhat '],
  [/কুড়িগ্রাম|কুড়িগ্রাম/g, ' kurigram '],
  [/গাইবান্ধা/g, ' gaibandha '],
  [/শেরপুর/g, ' sherpur '],
  [/নেত্রকোনা|নেত্রকোণা/g, ' netrokona '],
  [/লক্ষ্মীপুর|লক্ষীপুর|লক্ষিপুর/g, ' lakshmipur '],
  [/রাঙ্গামাটি|রাঙামাটি/g, ' rangamati '],
  [/বান্দরবান/g, ' bandarban '],
  [/খাগড়াছড়ি|খাগড়াছড়ি/g, ' khagrachhari '],
  [/মাদারীপুর|মাদারিপুর/g, ' madaripur '],
  [/শরীয়তপুর|শরীয়তপুর/g, ' shariatpur '],
  [/গোপালগঞ্জ/g, ' gopalganj '],
  [/রাজবাড়ী|রাজবাড়ী/g, ' rajbari '],
  [/ঝিনাইদহ/g, ' jhenaidah '],
  [/মাগুরা/g, ' magura '],
  [/নড়াইল|নড়াইল/g, ' narail '],
  [/চুয়াডাঙ্গা|চুয়াডাঙ্গা/g, ' chuadanga '],
  [/মেহেরপুর/g, ' meherpur '],
  [/বাগেরহাট/g, ' bagerhat '],
  [/ভোলা/g, ' bhola '],
  [/ঝালকাঠি|ঝালকাঠী/g, ' jhalokati '],
  [/পিরোজপুর/g, ' pirojpur '],
  [/বরগুনা/g, ' barguna '],
  [/জয়পুরহাট|জয়পুরহাট/g, ' joypurhat '],

  // High-volume Dhaka & Metro zones/areas
  [/মিরপুর/g, ' mirpur '],
  [/উত্তরা/g, ' uttara '],
  [/ধানমন্ডি|ধানমণ্ডি/g, ' dhanmondi '],
  [/গুলশান/g, ' gulshan '],
  [/বনানী|বনানি/g, ' banani '],
  [/মোহাম্মদপুর/g, ' mohammadpur '],
  [/বসুন্ধরা/g, ' bashundhara '],
  [/বাড্ডা/g, ' badda '],
  [/মহাখালী|মহাখালি/g, ' mohakhali '],
  [/ফার্মগেট/g, ' farmgate '],
  [/মতিঝিল/g, ' motijheel '],
  [/রামপুরা/g, ' rampura '],
  [/খিলগাঁও|খিলগাও/g, ' khilgaon '],
  [/যাত্রাবাড়ী|যাত্রাবাড়ী|যাত্রাবাড়ি/g, ' jatrabari '],
  [/কেরানীগঞ্জ|কেরানিগঞ্জ/g, ' keraniganj '],
  [/আটি\s*বাজার|আটিবাজার/g, ' ati bazar keraniganj '],
  [/কামরাঙ্গীরচর|কামরাঙ্গিরচর/g, ' kamrangirchar '],
  [/ডেমরা/g, ' demra '],
  [/কদমতলী|কদমতলি/g, ' kadamtali '],
  [/শ্যামপুর/g, ' shyampur '],
  [/সাভার/g, ' savar '],
  [/আশুলিয়া|আশুলিয়া/g, ' ashulia '],
  [/টঙ্গী|টঙ্গি/g, ' tongi '],
  [/পল্লবী|পল্লবি/g, ' pallabi '],
  [/কাফরুল/g, ' kafrul '],
  [/ক্যান্টনমেন্ট/g, ' cantonment '],
  [/তেজগাঁও|তেজগাও/g, ' tejgaon '],
  [/শাহবাগ/g, ' shahbag '],
  [/নিউ\s*মার্কেট/g, ' new market '],
  [/আজিমপুর/g, ' azimpur '],
  [/লালবাগ/g, ' lalbagh '],
  [/চকবাজার/g, ' chawkbazar '],
  [/ওয়ারী|ওয়ারী|ওয়ারি/g, ' wari '],
  [/সূত্রাপুর|সুত্রাপুর/g, ' sutrapur '],
  [/গেন্ডারিয়া|গেন্ডারিয়া/g, ' gendaria '],
  [/সবুজবাগ/g, ' sabujbagh '],
  [/মুগদা/g, ' mugda '],
  [/মালিবাগ/g, ' malibagh '],
  [/মগবাজার/g, ' moghbazar '],
  [/শান্তিনগর/g, ' shantinagar '],
  [/কাকরাইল/g, ' kakrail '],
  [/পল্টন/g, ' paltan '],
  [/সেগুনবাগিচা/g, ' segunbagicha '],
  [/কলাবাগান/g, ' kalabagan '],
  [/পান্থপথ/g, ' panthapath '],
  [/শ্যামলী|শ্যামলি/g, ' shyamoli '],
  [/কল্যাণপুর|কল্যানপুর/g, ' kallyanpur '],
  [/আদাবর/g, ' adabor '],
  [/হাজারীবাগ|হাজারিবাগ/g, ' hazaribagh '],
  [/বছিলা|বসিলা/g, ' bosila '],
  [/খিলক্ষেত/g, ' khilkhet '],
  [/নিকুঞ্জ/g, ' nikunja '],
  [/দক্ষিণখান|দক্ষিনখান/g, ' dakshinkhan '],
  [/উত্তরখান/g, ' uttarkhan '],
  [/তুরাগ/g, ' turag '],
  [/বারিধারা/g, ' baridhara '],
  [/আফতাবনগর/g, ' aftabnagar '],
  [/বনশ্রী|বনশ্রি/g, ' banasree '],
  [/আগ্রাবাদ/g, ' agrabad '],
  [/নাসিরাবাদ/g, ' nasirabad '],
  [/হালিশহর/g, ' halishahar '],
  [/জিন্দাবাজার/g, ' zindabazar '],
];

const NON_LOCATION_STOPWORDS = new Set([
  'road',
  'rd',
  'house',
  'h',
  'holding',
  'flat',
  'floor',
  'apt',
  'apartment',
  'block',
  'sec',
  'sector',
  'lane',
  'goli',
  'near',
  'beside',
  'opposite',
  'behind',
  'front',
  'market',
  'bazar',
  'bazaar',
  'mosque',
  'masjid',
  'school',
  'college',
  'hospital',
  'gate',
  'mor',
  'more',
  'chottor',
  'bangladesh',
  'bd',
  'district',
  'zila',
  'zilla',
  'thana',
  'upazila',
  'post',
  'po',
  'ps',
  'inside',
  'outside',
  'metro',
  'other',
  'city',
  'town',
  'sadar',
]);

function normalizeTextForMatching(raw: string): string {
  let text = raw.replace(/[\u09E6-\u09EF]/g, (ch) => BN_DIGIT_MAP[ch] ?? ch);
  for (const [pattern, replacement] of BANGLA_AND_SPELLING_ALIASES) {
    text = text.replace(pattern, replacement);
  }
  return text
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLocationLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips personal identifiers (phone numbers, emails, house/flat/road numbers)
 * so ONLY locality/area hints are ever sent to Gemini Free Tier.
 */
export function stripAddressPiiForAi(rawAddress: string): string {
  return rawAddress
    .replace(/[\u09E6-\u09EF]/g, (ch) => BN_DIGIT_MAP[ch] ?? ch)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, ' ')
    .replace(/(?:\+?88)?0?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}/g, ' ')
    .replace(/\b(?:house|holding|flat|floor|apt|apartment|suite|plot|shop|room|c\/o|care of|বাসা|বাড়ি|বাড়ি|ফ্ল্যাট|তলা|হোল্ডিং|রুম|দোকান)\s*(?:no\.?|নং|#|:|-)?\s*[a-z0-9/\-]{1,12}/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

async function getCachedPathaoCities(): Promise<PathaoCity[]> {
  const cached = await cacheGet<PathaoCity[]>(PATHAO_CITIES_CACHE_KEY);
  if (cached && cached.length > 0) return cached;
  const cities = await fetchPathaoCities();
  if (cities.length > 0) {
    void cacheSet(PATHAO_CITIES_CACHE_KEY, cities, PATHAO_LIST_TTL_SECONDS);
  }
  return cities;
}

async function getCachedPathaoZones(cityId: number): Promise<PathaoZone[]> {
  const key = `pathao:v1:zones:${cityId}`;
  const cached = await cacheGet<PathaoZone[]>(key);
  if (cached && cached.length > 0) return cached;
  const zones = await fetchPathaoZones(cityId);
  if (zones.length > 0) {
    void cacheSet(key, zones, PATHAO_LIST_TTL_SECONDS);
  }
  return zones;
}

async function getCachedPathaoAreas(zoneId: number): Promise<PathaoArea[]> {
  const key = `pathao:v1:areas:${zoneId}`;
  const cached = await cacheGet<PathaoArea[]>(key);
  if (cached && cached.length > 0) return cached;
  const areas = await fetchPathaoAreas(zoneId);
  if (areas.length > 0) {
    void cacheSet(key, areas, PATHAO_LIST_TTL_SECONDS);
  }
  return areas;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (!phrase || phrase.length < 2) return false;
  const re = new RegExp(`(?:^|\\s)${escapeRegex(phrase)}(?:$|\\s)`, 'i');
  return re.test(haystack);
}

function scoreCandidateName(normalizedAddress: string, rawName: string): number {
  const normName = normalizeLocationLabel(rawName);
  if (!normName || normName.length < 2) return 0;

  if (containsWholePhrase(normalizedAddress, normName)) {
    return 100 + normName.length * 2;
  }

  const tokens = normName
    .split(' ')
    .filter((token) => token.length >= 2 && !NON_LOCATION_STOPWORDS.has(token));
  if (tokens.length === 0) return 0;

  let matchedTokens = 0;
  let matchedChars = 0;
  for (const token of tokens) {
    if (containsWholePhrase(normalizedAddress, token)) {
      matchedTokens += 1;
      matchedChars += token.length;
    }
  }

  if (matchedTokens === 0) return 0;
  if (matchedTokens === tokens.length) {
    return 75 + matchedChars;
  }

  const ratio = matchedTokens / tokens.length;
  if (ratio >= 0.5 && matchedChars >= 4) {
    return Math.round(45 * ratio) + matchedChars;
  }

  return 0;
}

function rankCandidates<T extends { id: number; name: string }>(
  normalizedAddress: string,
  candidates: T[]
): Array<{ item: T; score: number }> {
  return candidates
    .map((item) => ({ item, score: scoreCandidateName(normalizedAddress, item.name) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
}

function pickBestCity(
  normalizedAddress: string,
  cities: PathaoCity[],
  customerPickedInsideDhaka: boolean
): { city: PathaoCity | null; explicitFromText: boolean } {
  const ranked = rankCandidates(normalizedAddress, cities);

  const strongNonDhaka = ranked.find(
    (entry) => entry.score >= 100 && entry.item.id !== 1 && !entry.item.name.toLowerCase().includes('dhaka')
  );
  if (strongNonDhaka) {
    return { city: strongNonDhaka.item, explicitFromText: true };
  }

  if (ranked.length > 0 && ranked[0].score >= 80) {
    return { city: ranked[0].item, explicitFromText: true };
  }

  if (customerPickedInsideDhaka) {
    const dhaka =
      cities.find((c) => c.id === 1) ??
      cities.find((c) => c.name.toLowerCase() === 'dhaka') ??
      null;
    return { city: dhaka, explicitFromText: false };
  }

  return { city: ranked[0]?.item ?? null, explicitFromText: Boolean(ranked[0]) };
}

function buildMismatchInfo(
  customerPickedInsideDhaka: boolean,
  matchedCity: PathaoCity | null
): { zoneMismatch: boolean; mismatchNote: string | null } {
  if (!matchedCity) return { zoneMismatch: false, mismatchNote: null };
  const matchedIsDhaka =
    matchedCity.id === 1 || matchedCity.name.trim().toLowerCase().includes('dhaka');

  if (customerPickedInsideDhaka && !matchedIsDhaka) {
    return {
      zoneMismatch: true,
      mismatchNote: `Zone mismatch: customer picked Inside Dhaka, address matched ${matchedCity.name}`,
    };
  }

  if (!customerPickedInsideDhaka && matchedIsDhaka) {
    return {
      zoneMismatch: true,
      mismatchNote: 'Zone mismatch: customer picked Outside Dhaka, address matched Dhaka',
    };
  }

  return { zoneMismatch: false, mismatchNote: null };
}

function pickBestArea(normalizedAddress: string, areas: PathaoArea[]): PathaoArea | null {
  const available = areas.filter((a) => a.homeDeliveryAvailable);
  if (available.length === 0) return null;
  const ranked = rankCandidates(normalizedAddress, available);
  if (ranked.length > 0 && ranked[0].score >= 60) {
    return ranked[0].item;
  }
  return null;
}

async function runGeminiPathaoFallback(params: {
  rawAddress: string;
  customerPickedInsideDhaka: boolean;
  cities: PathaoCity[];
  prefetchedCity?: PathaoCity | null;
  prefetchedZones?: PathaoZone[];
}): Promise<{
  city: PathaoCity;
  zone: PathaoZone;
  area: PathaoArea | null;
  confidence: PathaoMatchConfidence;
} | null> {
  const apiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_AI_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    ''
  ).trim();
  if (!apiKey) return null;

  const localityOnly = stripAddressPiiForAi(params.rawAddress);
  if (localityOnly.length < 3) return null;

  const [minLimit, dayLimit] = await Promise.all([
    checkRateLimit('rl:gemini-pathao:min', GEMINI_MINUTE_LIMIT, 60),
    checkRateLimit('rl:gemini-pathao:day', GEMINI_DAILY_LIMIT, 86_400),
  ]);
  if (!minLimit.allowed || !dayLimit.allowed) {
    console.warn('[PathaoMatcher] Gemini free-tier rate cap reached; skipping AI fallback');
    return null;
  }

  const modelName = (process.env.GEMINI_ADDRESS_MODEL || 'gemini-3.1-flash-lite').trim();

  async function callGeminiJson(prompt: string): Promise<Record<string, unknown> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_500);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(`[PathaoMatcher] Gemini HTTP ${res.status}:`, errText.slice(0, 200));
        return null;
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!rawText) return null;
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      return JSON.parse(cleaned) as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
    }
  }

  let targetCity = params.prefetchedCity ?? null;
  let targetZones = params.prefetchedZones ?? [];

  if (!targetCity) {
    const cityListCompact = params.cities.map((c) => `${c.id}:${c.name}`).join(', ');
    const cityPrompt = [
      'You are a Bangladesh courier address classifier.',
      'Return JSON only: {"cityId": number | null, "confidence": "HIGH" | "MEDIUM" | "LOW"}.',
      'Pick cityId ONLY from the provided Pathao cities list. If unsure, return cityId: null and confidence: "LOW".',
      `Customer selected delivery tier: ${params.customerPickedInsideDhaka ? 'Inside Dhaka' : 'Outside Dhaka'}.`,
      `Locality text: ${JSON.stringify(localityOnly)}`,
      `Pathao cities (id:name): ${cityListCompact}`,
    ].join('\n');

    const parsedCity = await callGeminiJson(cityPrompt);
    if (!parsedCity) return null;
    const cid = Number(parsedCity.cityId);
    const verifiedCity = params.cities.find((c) => c.id === cid) ?? null;
    if (!verifiedCity || parsedCity.confidence === 'LOW') return null;
    targetCity = verifiedCity;
  }

  if (targetZones.length === 0) {
    targetZones = await getCachedPathaoZones(targetCity.id);
  }
  if (targetZones.length === 0) return null;

  const zoneListCompact = targetZones.map((z) => `${z.id}:${z.name}`).join(', ');
  const zonePrompt = [
    'You are a Bangladesh Pathao courier zone matcher.',
    'Return JSON only: {"zoneId": number | null, "confidence": "HIGH" | "MEDIUM" | "LOW"}.',
    'Pick zoneId ONLY from the provided Pathao zones list. Only return "HIGH" when the locality clearly maps to that zone.',
    `City: ${targetCity.name} (id=${targetCity.id})`,
    `Locality text: ${JSON.stringify(localityOnly)}`,
    `Pathao zones (id:name): ${zoneListCompact}`,
  ].join('\n');

  const parsedZone = await callGeminiJson(zonePrompt);
  if (!parsedZone) return null;
  const zid = Number(parsedZone.zoneId);
  const verifiedZone = targetZones.find((z) => z.id === zid) ?? null;
  if (!verifiedZone) return null;

  const confidence: PathaoMatchConfidence =
    parsedZone.confidence === 'HIGH'
      ? 'HIGH'
      : parsedZone.confidence === 'MEDIUM'
        ? 'MEDIUM'
        : 'LOW';

  if (confidence !== 'HIGH') {
    return { city: targetCity, zone: verifiedZone, area: null, confidence };
  }

  const areas = await getCachedPathaoAreas(verifiedZone.id).catch(() => [] as PathaoArea[]);
  const matchedArea = pickBestArea(normalizeTextForMatching(params.rawAddress), areas);

  return {
    city: targetCity,
    zone: verifiedZone,
    area: matchedArea,
    confidence: 'HIGH',
  };
}

export async function resolveExpressAddressToPathao(input: {
  rawAddress: string;
  customerPickedInsideDhaka: boolean;
  allowAiFallback?: boolean;
}): Promise<PathaoAddressMatchResult> {
  const emptyResult: PathaoAddressMatchResult = {
    matched: false,
    confidence: 'LOW',
    source: 'none',
    cityId: null,
    cityName: null,
    zoneId: null,
    zoneName: null,
    areaId: null,
    areaName: null,
    zoneMismatch: false,
    mismatchNote: null,
  };

  const rawAddress = input.rawAddress.trim();
  if (rawAddress.length < 3) return emptyResult;

  const normalized = normalizeTextForMatching(rawAddress);
  const cacheFingerprint = crypto
    .createHash('sha256')
    .update(`${input.customerPickedInsideDhaka ? 'dhaka' : 'outside'}|${normalized}`)
    .digest('hex')
    .slice(0, 24);
  const cacheKey = `pathao:v1:expr-match:v1:${cacheFingerprint}`;

  // Tier 1: Redis Result Cache (<3ms)
  const cachedMatch = await cacheGet<PathaoAddressMatchResult>(cacheKey);
  if (cachedMatch && cachedMatch.matched && cachedMatch.cityId && cachedMatch.zoneId) {
    return { ...cachedMatch, source: 'redis_cache' };
  }

  // Tier 2: Deterministic Bangla/English Keyword Matcher over Redis-cached Pathao directory
  const cities = await getCachedPathaoCities();
  if (cities.length === 0) return emptyResult;

  const { city: candidateCity, explicitFromText } = pickBestCity(
    normalized,
    cities,
    input.customerPickedInsideDhaka
  );

  let zones: PathaoZone[] = [];
  if (candidateCity) {
    zones = await getCachedPathaoZones(candidateCity.id).catch(() => []);
    const rankedZones = rankCandidates(normalized, zones);
    const topZone = rankedZones[0];
    const secondZone = rankedZones[1];

    const isClearZoneWinner =
      Boolean(topZone) &&
      (topZone.score >= 100 ||
        (topZone.score >= 75 && (!secondZone || topZone.score - secondZone.score >= 15)));

    if (isClearZoneWinner && topZone) {
      const areas = await getCachedPathaoAreas(topZone.item.id).catch(() => [] as PathaoArea[]);
      const matchedArea = pickBestArea(normalized, areas);
      const mismatch = buildMismatchInfo(input.customerPickedInsideDhaka, candidateCity);

      const resolved: PathaoAddressMatchResult = {
        matched: true,
        confidence: 'HIGH',
        source: 'keyword_matcher',
        cityId: candidateCity.id,
        cityName: candidateCity.name,
        zoneId: topZone.item.id,
        zoneName: topZone.item.name,
        areaId: matchedArea?.id ?? null,
        areaName: matchedArea?.name ?? null,
        zoneMismatch: mismatch.zoneMismatch,
        mismatchNote: mismatch.mismatchNote,
      };

      void cacheSet(cacheKey, resolved, MATCH_CACHE_TTL_SECONDS);
      return resolved;
    }
  }

  // Tier 3: Optional PII-stripped Gemini Free API Fallback (async worker only)
  if (input.allowAiFallback) {
    try {
      const aiResult = await runGeminiPathaoFallback({
        rawAddress,
        customerPickedInsideDhaka: input.customerPickedInsideDhaka,
        cities,
        prefetchedCity: explicitFromText ? candidateCity : null,
        prefetchedZones: explicitFromText ? zones : [],
      });

      if (aiResult && aiResult.confidence === 'HIGH') {
        const mismatch = buildMismatchInfo(input.customerPickedInsideDhaka, aiResult.city);
        const resolved: PathaoAddressMatchResult = {
          matched: true,
          confidence: 'HIGH',
          source: 'gemini_fallback',
          cityId: aiResult.city.id,
          cityName: aiResult.city.name,
          zoneId: aiResult.zone.id,
          zoneName: aiResult.zone.name,
          areaId: aiResult.area?.id ?? null,
          areaName: aiResult.area?.name ?? null,
          zoneMismatch: mismatch.zoneMismatch,
          mismatchNote: mismatch.mismatchNote,
        };
        void cacheSet(cacheKey, resolved, MATCH_CACHE_TTL_SECONDS);
        return resolved;
      }
    } catch (aiErr) {
      console.warn(
        '[PathaoMatcher] Gemini fallback skipped due to error:',
        aiErr instanceof Error ? aiErr.message : aiErr
      );
    }
  }

  const mismatch = buildMismatchInfo(
    input.customerPickedInsideDhaka,
    explicitFromText ? candidateCity : null
  );
  return {
    ...emptyResult,
    cityId: explicitFromText ? (candidateCity?.id ?? null) : null,
    cityName: explicitFromText ? (candidateCity?.name ?? null) : null,
    zoneMismatch: mismatch.zoneMismatch,
    mismatchNote: mismatch.mismatchNote,
  };
}

export interface ExpressOrderPathaoEnrichment {
  skipped: boolean;
  matched: boolean;
  source: PathaoMatchSource;
  cityName: string | null;
  zoneName: string | null;
  areaName: string | null;
  zoneMismatch: boolean;
  mismatchNote: string | null;
}

/**
 * Enriches express-funnel orders (missing pathaoZoneId) by persisting verified
 * Pathao city/zone/area IDs into Address so they match Universal /checkout 1:1.
 * Never alters Universal /checkout addresses (which already have pathaoZoneId).
 */
export async function enrichExpressOrderPathaoAddress(
  orderId: string,
  options: { allowAiFallback?: boolean; timeoutMs?: number } = {}
): Promise<ExpressOrderPathaoEnrichment> {
  const skippedResult: ExpressOrderPathaoEnrichment = {
    skipped: true,
    matched: false,
    source: 'none',
    cityName: null,
    zoneName: null,
    areaName: null,
    zoneMismatch: false,
    mismatchNote: null,
  };

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      addressId: true,
      shippingAddress: {
        select: {
          id: true,
          street1: true,
          street2: true,
          city: true,
          pathaoCityId: true,
          pathaoZoneId: true,
          pathaoAreaId: true,
        },
      },
    },
  });

  const addr = order?.shippingAddress;
  if (!addr || addr.pathaoZoneId) {
    return skippedResult;
  }

  const rawAddress = [addr.street1, addr.street2, addr.city]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(', ');
  const customerPickedInsideDhaka =
    addr.pathaoCityId === 1 || addr.city.trim().toLowerCase().includes('dhaka');

  const timeoutMs = options.timeoutMs ?? 4_000;
  const match = await Promise.race<PathaoAddressMatchResult>([
    resolveExpressAddressToPathao({
      rawAddress,
      customerPickedInsideDhaka,
      allowAiFallback: options.allowAiFallback ?? true,
    }),
    new Promise<PathaoAddressMatchResult>((resolve) =>
      setTimeout(
        () =>
          resolve({
            matched: false,
            confidence: 'LOW',
            source: 'none',
            cityId: null,
            cityName: null,
            zoneId: null,
            zoneName: null,
            areaId: null,
            areaName: null,
            zoneMismatch: false,
            mismatchNote: null,
          }),
        timeoutMs
      )
    ),
  ]);

  if (match.matched && match.confidence === 'HIGH' && match.cityId && match.zoneId) {
    const resolvedZoneLabel = [match.zoneName, match.areaName].filter(Boolean).join(', ');
    await prisma.address
      .update({
        where: { id: addr.id },
        data: {
          pathaoCityId: match.cityId,
          pathaoZoneId: match.zoneId,
          pathaoAreaId: match.areaId,
          ...(match.cityName ? { city: match.cityName, state: match.cityName } : {}),
          ...(resolvedZoneLabel ? { street2: resolvedZoneLabel } : {}),
        },
      })
      .catch((err) => {
        console.error('[PathaoMatcher] Failed to persist matched Pathao IDs:', err);
      });
  }

  return {
    skipped: false,
    matched: match.matched && match.confidence === 'HIGH',
    source: match.source,
    cityName: match.cityName,
    zoneName: match.zoneName,
    areaName: match.areaName,
    zoneMismatch: match.zoneMismatch,
    mismatchNote: match.mismatchNote,
  };
}
