import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  uploadFile,
  uploadProductImage,
  validateImageUpload,
  ensureBucketInitialized,
} from '@/lib/storage/minio';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { adminHasAnyPermission, getVerifiedAdmin } from '@/lib/auth/admin-request';
import {
  enforceUploadPreconditions,
  sanitizeAdminUploadFolder,
  sanitizeUploadId,
  validateImageBuffer,
} from '@/lib/security/upload-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const admin = await getVerifiedAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!adminHasAnyPermission(admin, [
      ADMIN_PERMISSIONS.PRODUCTS_CREATE,
      ADMIN_PERMISSIONS.PRODUCTS_EDIT,
    ])) {
      return NextResponse.json({ error: 'Forbidden: Insufficient permissions' }, { status: 403 });
    }

    const preconditionError = await enforceUploadPreconditions(request, {
      scope: 'admin-generic',
      actorKey: admin.adminId,
      maxFileBytes: MAX_UPLOAD_BYTES,
      maxRequests: 60,
      windowSeconds: 300,
    });
    if (preconditionError) return preconditionError;

    await ensureBucketInitialized();
    const formData = await request.formData();
    const file = formData.get('file') as File | null;
    const rawFolder = (formData.get('folder') as string) || 'uploads';
    const folder = sanitizeAdminUploadFolder(rawFolder);

    if (!folder) {
      return NextResponse.json({ error: 'Invalid upload folder' }, { status: 400 });
    }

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

    let result: { key: string; url: string };

    if (folder.startsWith('products/')) {
      const productId = sanitizeUploadId(folder.replace('products/', ''), 'general');
      result = await uploadProductImage(buffer, productId, file.name, signatureCheck.mimeType);
    } else {
      result = await uploadFile(buffer, file.name, folder, signatureCheck.mimeType);
    }

    return NextResponse.json({
      success: true,
      key: result.key,
      url: result.url,
    });
  } catch (error) {
    console.error('Upload error:', error);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
}
