import { NextRequest, NextResponse } from 'next/server';
import { minio, BUCKET_NAME } from '@/lib/storage/minio';
import { getVerifiedAdmin } from '@/lib/auth/admin-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/health/minio
 *
 * Returns minimal liveness publicly; full MinIO diagnostics only for SUPER_ADMIN.
 */
export async function GET(request: NextRequest) {
  const admin = await getVerifiedAdmin(request).catch(() => null);
  const isSuperAdmin = admin?.role === 'SUPER_ADMIN';

  const config = isSuperAdmin
    ? {
        endpoint: process.env.MINIO_ENDPOINT || 'localhost',
        port: process.env.MINIO_PORT || '9000',
        useSSL: process.env.MINIO_USE_SSL || 'false',
        bucket: BUCKET_NAME,
        publicUrl: process.env.NEXT_PUBLIC_MINIO_PUBLIC_URL || '(not set)',
        hasAccessKey: !!process.env.MINIO_ACCESS_KEY,
        hasSecretKey: !!process.env.MINIO_SECRET_KEY,
      }
    : undefined;

  try {
    const bucketExists = await minio.bucketExists(BUCKET_NAME);
    return NextResponse.json({
      status: bucketExists ? 'ok' : 'degraded',
      ...(isSuperAdmin ? { bucketExists, config } : {}),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        status: 'error',
        ...(isSuperAdmin ? { message, config } : {}),
      },
      { status: 500 }
    );
  }
}
