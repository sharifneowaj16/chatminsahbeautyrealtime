import { NextResponse } from 'next/server';
import { getWhatsAppNumber } from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

export async function GET() {
  const number = getWhatsAppNumber();
  return NextResponse.json(
    { number },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=3600',
      },
    }
  );
}
