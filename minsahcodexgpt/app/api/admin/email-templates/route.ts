import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import {
  requireAdminMutationPermission,
  requireAdminPermission,
} from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { response } = await requireAdminPermission(
      request,
      ADMIN_PERMISSIONS.SETTINGS_VIEW
    );
    if (response) return response;

    const config = await prisma.siteConfig.findUnique({
      where: { key: 'EMAIL_TEMPLATES_CONFIG' },
    });

    return NextResponse.json({
      success: true,
      templates: config?.value || null,
    });
  } catch (error) {
    console.error('GET /api/admin/email-templates error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { response } = await requireAdminMutationPermission(
      request,
      ADMIN_PERMISSIONS.SETTINGS_EDIT
    );
    if (response) return response;

    const body = await request.json();
    const config = await prisma.siteConfig.upsert({
      where: { key: 'EMAIL_TEMPLATES_CONFIG' },
      update: { value: body },
      create: { key: 'EMAIL_TEMPLATES_CONFIG', value: body },
    });

    return NextResponse.json({ success: true, config });
  } catch (error) {
    console.error('POST /api/admin/email-templates error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
