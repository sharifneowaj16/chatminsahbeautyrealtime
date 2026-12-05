import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/lib/auth/session';
import { AddressType } from '@/generated/prisma/client';
import { normalizeBangladeshPhoneNumber } from '@/lib/phone';
import { checkRateLimit } from '@/lib/cache/redis';

export const dynamic = 'force-dynamic';

function cleanStr(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function parseOptionalInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseAddressType(value: unknown): AddressType {
  const norm = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return norm === 'BILLING' ? AddressType.BILLING : AddressType.SHIPPING;
}

// GET /api/addresses — fetch all addresses for logged-in user
export async function GET(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const addresses = await prisma.address.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });

    return NextResponse.json(
      { addresses },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (error) {
    console.error('Error fetching addresses:', error);
    return NextResponse.json({ error: 'Failed to fetch addresses' }, { status: 500 });
  }
}

// POST /api/addresses — create a new address (strict allowlist + validation)
export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = await checkRateLimit(`addresses:write:${userId}`, 30, 600);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many address updates. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(rl.resetIn) } }
      );
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const addressType = parseAddressType(body.type);
    const isDefault = body.isDefault === true;
    const firstName = cleanStr(body.firstName, 80);
    const lastName = cleanStr(body.lastName, 80);
    const company = cleanStr(body.company, 120) || null;
    const street1 = cleanStr(body.street1, 240);
    const street2 = cleanStr(body.street2, 240) || null;
    const city = cleanStr(body.city, 80);
    const state = cleanStr(body.state, 80);
    const postalCode = cleanStr(body.postalCode, 20);
    const country = cleanStr(body.country, 60) || 'Bangladesh';
    const rawPhone = cleanStr(body.phone, 30);

    if (!firstName || !street1 || !city || !state) {
      return NextResponse.json(
        { error: 'First name, street address, city, and division are required.' },
        { status: 400 }
      );
    }

    let normalizedPhone: string | null = null;
    if (rawPhone) {
      normalizedPhone = normalizeBangladeshPhoneNumber(rawPhone);
      if (!normalizedPhone) {
        return NextResponse.json(
          { error: 'Please enter a valid 11-digit Bangladesh mobile number (01XXXXXXXXX).' },
          { status: 400 }
        );
      }
    }

    const pathaoCityId = parseOptionalInt(body.pathao_city_id ?? body.pathaoCityId);
    const pathaoZoneId = parseOptionalInt(body.pathao_zone_id ?? body.pathaoZoneId);
    const pathaoAreaId = parseOptionalInt(body.pathao_area_id ?? body.pathaoAreaId);

    const address = await prisma.$transaction(async (tx) => {
      if (isDefault) {
        await tx.address.updateMany({
          where: { userId, type: addressType },
          data: { isDefault: false },
        });
      }

      return tx.address.create({
        data: {
          userId,
          type: addressType,
          isDefault,
          firstName,
          lastName,
          company,
          street1,
          street2,
          city,
          state,
          postalCode,
          country,
          phone: normalizedPhone,
          pathaoCityId,
          pathaoZoneId,
          pathaoAreaId,
        },
      });
    });

    return NextResponse.json({ address }, { status: 201 });
  } catch (error) {
    console.error('Error creating address:', error);
    return NextResponse.json({ error: 'Failed to create address' }, { status: 500 });
  }
}
