import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { listAllObjects, deleteFile, uploadMediaFile, validateImageUpload } from '@/lib/storage/minio';
import { requireAdminUploadPermission, CONTENT_UPLOAD_PERMISSIONS } from '@/lib/auth/upload-route-guard';
import {
  enforceUploadPreconditions,
  isAllowedManagedMediaKey,
  validateImageBuffer,
} from '@/lib/security/upload-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

// GET /api/media - List all files in MinIO
export async function GET(request: NextRequest) {
  const guard = await requireAdminUploadPermission(request, CONTENT_UPLOAD_PERMISSIONS);
  if (guard) return guard;

  try {
    const { searchParams } = new URL(request.url);
    const folder = searchParams.get('folder') || '';

    const files = await listAllObjects(folder);

    const totalSize = files.reduce((acc, f) => acc + f.size, 0);
    const images = files.filter((f) =>
      /\.(jpg|jpeg|png|webp|gif)$/i.test(f.name)
    );

    return NextResponse.json({
      success: true,
      files,
      stats: {
        total: files.length,
        images: images.length,
        totalSize,
        totalSizeMB: (totalSize / (1024 * 1024)).toFixed(2),
      },
    });
  } catch (error) {
    console.error('Media list error:', error);
    return NextResponse.json({ error: 'Failed to list media files' }, { status: 500 });
  }
}

// POST /api/media - Upload a file to the media folder
export async function POST(request: NextRequest) {
  const guard = await requireAdminUploadPermission(request, CONTENT_UPLOAD_PERMISSIONS);
  if (guard) return guard;

  const preconditionError = await enforceUploadPreconditions(request, {
    scope: 'admin-media',
    maxFileBytes: MAX_MEDIA_BYTES,
    maxRequests: 60,
    windowSeconds: 300,
  });
  if (preconditionError) return preconditionError;

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;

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

    const result = await uploadMediaFile(buffer, file.name, signatureCheck.mimeType);

    return NextResponse.json({
      success: true,
      key: result.key,
      url: result.url,
    });
  } catch (error) {
    console.error('Media upload error:', error);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}

// DELETE /api/media - Delete a file from MinIO
export async function DELETE(request: NextRequest) {
  const guard = await requireAdminUploadPermission(request, CONTENT_UPLOAD_PERMISSIONS);
  if (guard) return guard;

  try {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');

    if (!key) {
      return NextResponse.json({ error: 'File key is required' }, { status: 400 });
    }

    if (!isAllowedManagedMediaKey(key)) {
      return NextResponse.json({ error: 'Invalid or protected file key' }, { status: 400 });
    }

    await deleteFile(key);

    return NextResponse.json({ success: true, message: 'File deleted' });
  } catch (error) {
    console.error('Media delete error:', error);
    return NextResponse.json({ error: 'Failed to delete file' }, { status: 500 });
  }
}
