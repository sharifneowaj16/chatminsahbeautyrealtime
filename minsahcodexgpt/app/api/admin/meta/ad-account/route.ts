import { NextRequest, NextResponse } from 'next/server';
import { requireAdminPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { getAdAccount } from '@/lib/meta-business/marketing';
import { metaErrorResponse } from '@/app/api/admin/meta/_shared/response';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { response } = await requireAdminPermission(
    request,
    ADMIN_PERMISSIONS.META_OPS_VIEW
  );
  if (response) return response;
  try {
    return NextResponse.json({ account: await getAdAccount() });
  } catch (error) {
    return metaErrorResponse(error);
  }
}
