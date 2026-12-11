import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/app/api/auth/_utils';
import { uploadAvatar, validateImageUpload } from '@/lib/storage/minio';
import {
  enforceUploadPreconditions,
  validateImageBuffer,
} from '@/lib/security/upload-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const preconditionError = await enforceUploadPreconditions(request, {
      scope: 'auth-avatar',
      actorKey: userId,
      maxFileBytes: MAX_AVATAR_BYTES,
      maxRequests: 15,
      windowSeconds: 300,
    });
    if (preconditionError) return preconditionError;

    const formData = await request.formData();
    const file = (formData.get('avatar') || formData.get('file')) as File | null;

    if (!file) {
      return NextResponse.json({ error: 'No avatar file provided' }, { status: 400 });
    }

    const validation = validateImageUpload({ size: file.size, type: file.type }, 5);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const signatureCheck = validateImageBuffer(buffer, 5);
    if (!signatureCheck.valid) {
      return NextResponse.json({ error: signatureCheck.error }, { status: 400 });
    }

    const result = await uploadAvatar(buffer, userId, file.name, signatureCheck.mimeType);

    await prisma.user.update({
      where: { id: userId },
      data: { avatar: result.url },
    });

    return NextResponse.json({
      message: 'Avatar updated successfully',
      avatarUrl: result.url,
    });
  } catch (error) {
    console.error('Error uploading avatar:', error);
    return NextResponse.json({ error: 'Failed to upload avatar' }, { status: 500 });
  }
}
