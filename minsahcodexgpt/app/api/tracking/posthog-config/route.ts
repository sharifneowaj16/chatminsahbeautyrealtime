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

  const host = (
    process.env.POSTHOG_HOST ||
    process.env.NEXT_PUBLIC_POSTHOG_HOST ||
    'https://us.i.posthog.com'
  ).trim();

  const enabled =
    process.env.NEXT_PUBLIC_POSTHOG_ENABLED !== 'false' && Boolean(key);

  const replayEnabled =
    enabled && process.env.NEXT_PUBLIC_POSTHOG_REPLAY_ENABLED !== 'false';

  return NextResponse.json(
    {
      enabled,
      key: enabled ? key : '',
      host: enabled ? host : '',
      replayEnabled,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
