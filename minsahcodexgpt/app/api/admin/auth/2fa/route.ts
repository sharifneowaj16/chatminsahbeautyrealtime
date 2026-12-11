import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { verifyPassword } from '@/lib/auth/password';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import {
  requireAdminMutationPermission,
  requireAdminPermission,
} from '@/app/api/admin/_utils';
import {
  beginAdminTwoFactorEnrollment,
  confirmAdminTwoFactorEnrollment,
  disableAdminTwoFactor,
  getAdminTwoFactorState,
  verifyAdminTwoFactorCode,
} from '@/lib/auth/admin-totp';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/auth/2fa
 * Returns the authenticated admin's own 2FA enrollment state.
 */
export async function GET(request: NextRequest) {
  const { admin, response } = await requireAdminPermission(
    request,
    ADMIN_PERMISSIONS.DASHBOARD,
  );
  if (response || !admin) return response!;

  const state = await getAdminTwoFactorState(admin.adminId, admin.role);
  return NextResponse.json(
    {
      success: true,
      ...state,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * POST /api/admin/auth/2fa
 * Supports actions: "setup" | "confirm" | "disable" for the authenticated admin's own account.
 */
export async function POST(request: NextRequest) {
  const { admin, response } = await requireAdminMutationPermission(
    request,
    ADMIN_PERMISSIONS.DASHBOARD,
  );
  if (response || !admin) return response!;

  try {
    const body = (await request.json().catch(() => null)) as {
      action?: string;
      totpCode?: string;
      password?: string;
    } | null;

    const action = typeof body?.action === 'string' ? body.action.trim().toLowerCase() : '';

    if (action === 'setup') {
      const enrollment = await beginAdminTwoFactorEnrollment({
        adminId: admin.adminId,
        email: admin.email,
      });
      return NextResponse.json(
        {
          success: true,
          ...enrollment,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'confirm') {
      const totpCode = typeof body?.totpCode === 'string' ? body.totpCode.trim() : '';
      if (!totpCode) {
        return NextResponse.json(
          { error: 'Please enter the 6-digit code from your authenticator app.' },
          { status: 400 },
        );
      }

      const result = await confirmAdminTwoFactorEnrollment({
        adminId: admin.adminId,
        totpCode,
      });
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 });
      }

      return NextResponse.json(
        {
          success: true,
          enabled: true,
          enrolledAt: result.enrolledAt,
          backupCodes: result.backupCodes,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'disable') {
      const password = typeof body?.password === 'string' ? body.password : '';
      const totpCode = typeof body?.totpCode === 'string' ? body.totpCode.trim() : '';

      if (!password || !totpCode) {
        return NextResponse.json(
          { error: 'Current password and authenticator code are required to disable 2FA.' },
          { status: 400 },
        );
      }

      const state = await getAdminTwoFactorState(admin.adminId, admin.role);
      if (state.envEnforced && !state.enrolledAt) {
        return NextResponse.json(
          {
            error:
              '2FA is enforced via ADMIN_OWNER_TOTP_SECRET in server environment variables and cannot be disabled from UI.',
          },
          { status: 403 },
        );
      }

      const dbAdmin = await prisma.adminUser.findUnique({
        where: { id: admin.adminId },
        select: { passwordHash: true, role: true },
      });
      if (!dbAdmin) {
        return NextResponse.json({ error: 'Admin user not found' }, { status: 404 });
      }

      const passwordOk = await verifyPassword(password, dbAdmin.passwordHash);
      if (!passwordOk) {
        return NextResponse.json({ error: 'Invalid password' }, { status: 401 });
      }

      const codeOk = await verifyAdminTwoFactorCode({
        adminId: admin.adminId,
        adminRole: dbAdmin.role,
        code: totpCode,
      });
      if (!codeOk.ok) {
        return NextResponse.json({ error: codeOk.error }, { status: 401 });
      }

      await disableAdminTwoFactor(admin.adminId);
      return NextResponse.json(
        {
          success: true,
          enabled: state.envEnforced,
          envEnforced: state.envEnforced,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return NextResponse.json(
      { error: 'Invalid action. Use "setup", "confirm", or "disable".' },
      { status: 400 },
    );
  } catch (error) {
    console.error('[POST /api/admin/auth/2fa] Error:', error);
    return NextResponse.json(
      { error: 'Unable to update two-factor authentication settings.' },
      { status: 500 },
    );
  }
}
