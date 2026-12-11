import { NextRequest, NextResponse } from 'next/server';
import { requireAdminMutationPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { ensureBucketInitialized, uploadFile } from '@/lib/storage/minio';
import {
  enforceUploadPreconditions,
  validateSocialMediaBuffer,
} from '@/lib/security/upload-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const { admin, response } = await requireAdminMutationPermission(
    request,
    ADMIN_PERMISSIONS.META_SOCIAL_OPERATE
  );
  if (response) return response;

  const preconditionError = await enforceUploadPreconditions(request, {
    scope: 'admin-social',
    actorKey: admin.adminId,
    maxFileBytes: MAX_FILE_SIZE_BYTES,
    maxRequests: 40,
    windowSeconds: 300,
  });
  if (preconditionError) return preconditionError;

  try {
    await ensureBucketInitialized();
    const formData = await request.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: 'File must be 25MB or smaller' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const mediaCheck = validateSocialMediaBuffer(buffer, file.type, MAX_FILE_SIZE_BYTES);
    if (!mediaCheck.valid) {
      return NextResponse.json({ error: mediaCheck.error }, { status: 400 });
    }

    const folder = `media/social/outgoing/${admin.adminId}`;
    const result = await uploadFile(buffer, file.name, folder, mediaCheck.mimeType);

    return NextResponse.json({
      success: true,
      key: result.key,
      url: result.url,
      mimeType: mediaCheck.mimeType,
      fileName: file.name,
      size: buffer.length,
    });
  } catch (error) {
    console.error('Social upload error:', error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Upload failed',
      },
      { status: 500 }
    );
  }
}
