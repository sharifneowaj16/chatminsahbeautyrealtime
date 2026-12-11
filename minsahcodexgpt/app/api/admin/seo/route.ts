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
      ADMIN_PERMISSIONS.CONTENT_MANAGE
    );
    if (response) return response;

    const config = await prisma.siteConfig.findUnique({
      where: { key: 'SITE_SEO_CONFIG' },
    });

    return NextResponse.json({
      success: true,
      config: config?.value || null,
    });
  } catch (error) {
    console.error('GET /api/admin/seo error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { response } = await requireAdminMutationPermission(
      request,
      ADMIN_PERMISSIONS.CONTENT_MANAGE
    );
    if (response) return response;

    const body = await request.json();
    const config = await prisma.siteConfig.upsert({
      where: { key: 'SITE_SEO_CONFIG' },
      update: { value: body },
      create: { key: 'SITE_SEO_CONFIG', value: body },
    });

    return NextResponse.json({ success: true, config });
  } catch (error) {
    console.error('POST /api/admin/seo error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
