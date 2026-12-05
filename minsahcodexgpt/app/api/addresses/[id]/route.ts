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

// PATCH /api/addresses/[id] — update an address (strict field allowlist, zero mass assignment)
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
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

    const { id } = await params;
    const existing = await prisma.address.findFirst({ where: { id, userId } });
    if (!existing) {
      return NextResponse.json({ error: 'Address not found' }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const updateData: Record<string, unknown> = {};

    if (body.type !== undefined) {
      const normType = typeof body.type === 'string' ? body.type.trim().toUpperCase() : '';
      if (normType !== 'SHIPPING' && normType !== 'BILLING') {
        return NextResponse.json({ error: 'Invalid address type' }, { status: 400 });
      }
      updateData.type = normType === 'BILLING' ? AddressType.BILLING : AddressType.SHIPPING;
    }

    if (body.isDefault !== undefined) {
      if (typeof body.isDefault !== 'boolean') {
        return NextResponse.json({ error: 'isDefault must be a boolean' }, { status: 400 });
      }
      updateData.isDefault = body.isDefault;
    }

    if (body.firstName !== undefined) {
      const v = cleanStr(body.firstName, 80);
      if (!v) return NextResponse.json({ error: 'First name is required' }, { status: 400 });
      updateData.firstName = v;
    }
    if (body.lastName !== undefined) updateData.lastName = cleanStr(body.lastName, 80);
    if (body.company !== undefined) updateData.company = cleanStr(body.company, 120) || null;
    if (body.street1 !== undefined) {
      const v = cleanStr(body.street1, 240);
      if (!v) return NextResponse.json({ error: 'Street address is required' }, { status: 400 });
      updateData.street1 = v;
    }
    if (body.street2 !== undefined) updateData.street2 = cleanStr(body.street2, 240) || null;
    if (body.city !== undefined) {
      const v = cleanStr(body.city, 80);
      if (!v) return NextResponse.json({ error: 'City is required' }, { status: 400 });
      updateData.city = v;
    }
    if (body.state !== undefined) {
      const v = cleanStr(body.state, 80);
      if (!v) return NextResponse.json({ error: 'Division is required' }, { status: 400 });
      updateData.state = v;
    }
    if (body.postalCode !== undefined) updateData.postalCode = cleanStr(body.postalCode, 20);
    if (body.country !== undefined) updateData.country = cleanStr(body.country, 60) || 'Bangladesh';

    if (body.phone !== undefined) {
      const rawPhone = cleanStr(body.phone, 30);
      if (!rawPhone) {
        updateData.phone = null;
      } else {
        const normalizedPhone = normalizeBangladeshPhoneNumber(rawPhone);
        if (!normalizedPhone) {
          return NextResponse.json(
            { error: 'Please enter a valid 11-digit Bangladesh mobile number (01XXXXXXXXX).' },
            { status: 400 }
          );
        }
        updateData.phone = normalizedPhone;
      }
    }

    if (body.pathao_city_id !== undefined || body.pathaoCityId !== undefined) {
      updateData.pathaoCityId = parseOptionalInt(body.pathao_city_id ?? body.pathaoCityId);
    }
    if (body.pathao_zone_id !== undefined || body.pathaoZoneId !== undefined) {
      updateData.pathaoZoneId = parseOptionalInt(body.pathao_zone_id ?? body.pathaoZoneId);
    }
    if (body.pathao_area_id !== undefined || body.pathaoAreaId !== undefined) {
      updateData.pathaoAreaId = parseOptionalInt(body.pathao_area_id ?? body.pathaoAreaId);
    }

    const targetType = (updateData.type as AddressType | undefined) ?? existing.type;

    const updated = await prisma.$transaction(async (tx) => {
      if (updateData.isDefault === true) {
        await tx.address.updateMany({
          where: { userId, type: targetType, id: { not: id } },
          data: { isDefault: false },
        });
      }

      return tx.address.update({
        where: { id },
        data: updateData,
      });
    });

    return NextResponse.json({ address: updated });
  } catch (error) {
    console.error('Error updating address:', error);
    return NextResponse.json({ error: 'Failed to update address' }, { status: 500 });
  }
}

// DELETE /api/addresses/[id] — delete an address
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const existing = await prisma.address.findFirst({ where: { id, userId } });
    if (!existing) {
      return NextResponse.json({ error: 'Address not found' }, { status: 404 });
    }

    await prisma.address.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting address:', error);
    return NextResponse.json({ error: 'Failed to delete address' }, { status: 500 });
  }
}
