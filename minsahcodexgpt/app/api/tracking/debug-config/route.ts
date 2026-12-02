import { NextResponse } from 'next/server';
import { resolveMbDebugRuntimeConfig } from '@/lib/tracking/debug-config';

export const dynamic = 'force-dynamic';

export async function GET() {
  const config = resolveMbDebugRuntimeConfig(process.env);
  return NextResponse.json(config, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
