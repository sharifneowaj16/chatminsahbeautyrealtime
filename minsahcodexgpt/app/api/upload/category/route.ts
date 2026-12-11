import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  uploadCategoryImage,
  validateImageUpload,
} from '@/lib/storage/minio';
import { requireAdminUploadPermission, CONTENT_UPLOAD_PERMISSIONS } from '@/lib/auth/upload-route-guard';
import {
  enforceUploadPreconditions,
  sanitizeUploadId,
  validateImageBuffer,
} from '@/lib/security/upload-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const guard = await requireAdminUploadPermission(request, CONTENT_UPLOAD_PERMISSIONS);
  if (guard) return guard;

  const preconditionError = await enforceUploadPreconditions(request, {
    scope: 'upload-category',
    maxFileBytes: MAX_UPLOAD_BYTES,
    maxRequests: 60,
    windowSeconds: 300,
  });
  if (preconditionError) return preconditionError;

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const categoryId = sanitizeUploadId(
      formData.get('categoryId') as string | null,
      'general'
    );

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    const validation = validateImageUpload({ size: file.size, type: file.type });
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const signatureCheck = validateImageBuffer(buffer, 10);
    if (!signatureCheck.valid) {
      return NextResponse.json({ error: signatureCheck.error }, { status: 400 });
    }

    const result = await uploadCategoryImage(buffer, categoryId, file.name, signatureCheck.mimeType);

    return NextResponse.json({
      success: true,
      key: result.key,
      url: result.url,
    });
  } catch (error) {
    console.error('Category image upload error:', error);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}
