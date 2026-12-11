import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { uploadAvatar, validateImageUpload } from '@/lib/storage/minio';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import {
  enforceUploadPreconditions,
  validateImageBuffer,
} from '@/lib/security/upload-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_AVATAR_BYTES = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  const authenticatedUserId = await getAuthenticatedUserId(request);
  if (!authenticatedUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const preconditionError = await enforceUploadPreconditions(request, {
    scope: 'upload-avatar',
    actorKey: authenticatedUserId,
    maxFileBytes: MAX_AVATAR_BYTES,
    maxRequests: 15,
    windowSeconds: 300,
  });
  if (preconditionError) return preconditionError;

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const requestedUserId = formData.get('userId') as string | null;
    const userId = requestedUserId || authenticatedUserId;

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    if (requestedUserId && requestedUserId !== authenticatedUserId) {
      return NextResponse.json({ error: 'Forbidden: Cannot upload avatar for another user' }, { status: 403 });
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

    const result = await uploadAvatar(buffer, userId, file.name, signatureCheck.mimeType);

    return NextResponse.json({
      success: true,
      key: result.key,
      url: result.url,
    });
  } catch (error) {
    console.error('Avatar upload error:', error);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}
