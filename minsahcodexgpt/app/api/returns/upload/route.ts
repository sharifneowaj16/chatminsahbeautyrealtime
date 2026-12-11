import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import {
  deleteFile,
  ensureBucketInitialized,
  uploadFile,
  validateImageUpload,
} from '@/lib/storage/minio';
import {
  enforceUploadPreconditions,
  validateImageBuffer,
} from '@/lib/security/upload-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_RETURN_BYTES = 5 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const preconditionError = await enforceUploadPreconditions(request, {
      scope: 'returns-upload',
      actorKey: userId,
      maxFileBytes: MAX_RETURN_BYTES,
      maxRequests: 20,
      windowSeconds: 300,
    });
    if (preconditionError) return preconditionError;

    const formData = await request.formData();
    const file = (formData.get('image') || formData.get('file')) as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No image file provided' }, { status: 400 });
    }

    const validation = validateImageUpload({ size: file.size, type: file.type }, 5);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    await ensureBucketInitialized();

    const buffer = Buffer.from(await file.arrayBuffer());
    const signatureCheck = validateImageBuffer(buffer, 5);
    if (!signatureCheck.valid) {
      return NextResponse.json({ error: signatureCheck.error }, { status: 400 });
    }

    const result = await uploadFile(buffer, file.name, `returns/${userId}`, signatureCheck.mimeType);

    return NextResponse.json({
      success: true,
      key: result.key,
      url: result.url,
    });
  } catch (error) {
    console.error('Return evidence upload error:', error);
    return NextResponse.json({ error: 'Failed to upload image' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');

    if (!key) {
      return NextResponse.json({ error: 'Image key is required' }, { status: 400 });
    }

    if (key.includes('..') || !key.startsWith(`returns/${userId}/`)) {
      return NextResponse.json({ error: 'Invalid image key' }, { status: 403 });
    }

    await deleteFile(key);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Return evidence delete error:', error);
    return NextResponse.json({ error: 'Failed to delete image' }, { status: 500 });
  }
}
