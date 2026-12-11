import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { verifyPassword } from '@/lib/auth/password';
import { generateAdminTokenPair } from '@/lib/auth/jwt';
import { checkRateLimit } from '@/lib/cache/redis';
import { hashAdminRefreshToken } from '@/lib/auth/admin-refresh-token';
import { getTrustedClientIp } from '@/lib/security/client-ip';
import {
  createAdminTwoFactorChallengeToken,
  getAdminTwoFactorState,
  verifyAdminTwoFactorChallengeToken,
  verifyAdminTwoFactorCode,
} from '@/lib/auth/admin-totp';

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as {
      email?: string;
      password?: string;
      totpCode?: string;
      challengeToken?: string;
    } | null;

    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const ip = getTrustedClientIp(request);
    const totpCode = typeof body.totpCode === 'string' ? body.totpCode.trim() : '';
    const challengeToken = typeof body.challengeToken === 'string' ? body.challengeToken.trim() : '';

    let admin: Awaited<ReturnType<typeof prisma.adminUser.findUnique>> = null;

    // Step 2 path: completing an active 2FA challenge with challengeToken + totpCode
    if (challengeToken) {
      const challengeRateLimit = await checkRateLimit(`admin-2fa:ip:${ip}`, 10, 900);
      if (!challengeRateLimit.allowed) {
        const resetIn = Math.max(challengeRateLimit.resetIn, 60);
        return NextResponse.json(
          {
            error: 'Too many verification attempts. Please try again later.',
            retryAfter: resetIn,
          },
          { status: 429, headers: { 'Retry-After': resetIn.toString() } },
        );
      }

      const verifiedChallenge = verifyAdminTwoFactorChallengeToken({
        token: challengeToken,
        ip,
      });
      if (!verifiedChallenge.ok) {
        return NextResponse.json(
          { error: verifiedChallenge.error, code: 'INVALID_2FA_CHALLENGE' },
          { status: 401 },
        );
      }

      admin = await prisma.adminUser.findUnique({
        where: { id: verifiedChallenge.adminId },
      });

      if (!admin || admin.status !== 'ACTIVE') {
        return NextResponse.json(
          { error: 'Your account is unavailable or suspended' },
          { status: 403 },
        );
      }

      const admin2faLimit = await checkRateLimit(`admin-2fa:admin:${admin.id}`, 5, 900);
      if (!admin2faLimit.allowed) {
        const resetIn = Math.max(admin2faLimit.resetIn, 60);
        return NextResponse.json(
          {
            error: 'Too many invalid 2FA attempts. Please wait before trying again.',
            retryAfter: resetIn,
          },
          { status: 429, headers: { 'Retry-After': resetIn.toString() } },
        );
      }

      const codeResult = await verifyAdminTwoFactorCode({
        adminId: admin.id,
        adminRole: admin.role,
        code: totpCode,
      });
      if (!codeResult.ok) {
        return NextResponse.json(
          {
            error: codeResult.error,
            code: 'INVALID_2FA_CODE',
            requiresTwoFactor: true,
          },
          { status: 401 },
        );
      }
    } else {
      // Step 1 path: email + password (+ optional totpCode in a single request)
      const { email, password } = body;

      if (!email || !password) {
        return NextResponse.json(
          { error: 'Email and password are required' },
          { status: 400 },
        );
      }

      const normalizedEmail = email.toLowerCase().trim();

      // Rate limiting - per trusted IP and per email (15-minute window)
      const [ipRateLimit, emailRateLimit] = await Promise.all([
        checkRateLimit(`admin-login:ip:${ip}`, 5, 900),
        checkRateLimit(`admin-login:email:${normalizedEmail}`, 8, 900),
      ]);

      if (!ipRateLimit.allowed || !emailRateLimit.allowed) {
        const resetIn = Math.max(ipRateLimit.resetIn, emailRateLimit.resetIn, 60);
        return NextResponse.json(
          {
            error: 'Too many login attempts. Please try again later.',
            retryAfter: resetIn,
          },
          {
            status: 429,
            headers: {
              'Retry-After': resetIn.toString(),
            },
          },
        );
      }

      admin = await prisma.adminUser.findUnique({
        where: { email: normalizedEmail },
      });

      if (!admin) {
        return NextResponse.json(
          { error: 'Invalid email or password' },
          { status: 401 },
        );
      }

      if (admin.status !== 'ACTIVE') {
        return NextResponse.json(
          { error: 'Your account has been suspended' },
          { status: 403 },
        );
      }

      const isValid = await verifyPassword(password, admin.passwordHash);
      if (!isValid) {
        return NextResponse.json(
          { error: 'Invalid email or password' },
          { status: 401 },
        );
      }

      // Check Two-Factor Authentication requirement
      const twoFactorState = await getAdminTwoFactorState(admin.id, admin.role);

      if (twoFactorState.enabled) {
        if (!totpCode) {
          const nextChallengeToken = createAdminTwoFactorChallengeToken({
            adminId: admin.id,
            email: admin.email,
            ip,
          });
          return NextResponse.json(
            {
              success: false,
              requiresTwoFactor: true,
              challengeToken: nextChallengeToken,
              message: 'Enter the 6-digit code from your authenticator app.',
            },
            { status: 200, headers: { 'Cache-Control': 'no-store' } },
          );
        }

        const admin2faLimit = await checkRateLimit(`admin-2fa:admin:${admin.id}`, 5, 900);
        if (!admin2faLimit.allowed) {
          const resetIn = Math.max(admin2faLimit.resetIn, 60);
          return NextResponse.json(
            {
              error: 'Too many invalid 2FA attempts. Please wait before trying again.',
              retryAfter: resetIn,
            },
            { status: 429, headers: { 'Retry-After': resetIn.toString() } },
          );
        }

        const codeResult = await verifyAdminTwoFactorCode({
          adminId: admin.id,
          adminRole: admin.role,
          code: totpCode,
        });
        if (!codeResult.ok) {
          return NextResponse.json(
            {
              error: codeResult.error,
              code: 'INVALID_2FA_CODE',
              requiresTwoFactor: true,
            },
            { status: 401 },
          );
        }
      } else if (
        process.env.ADMIN_REQUIRE_2FA_FOR_OWNER === 'true' &&
        admin.role === 'SUPER_ADMIN'
      ) {
        return NextResponse.json(
          {
            error:
              'Two-factor authentication is mandatory for owner accounts. Configure ADMIN_OWNER_TOTP_SECRET or enroll 2FA.',
            code: 'ADMIN_2FA_REQUIRED',
          },
          { status: 403 },
        );
      }
    }

    // Generate tokens only after password (+ 2FA when enabled) have succeeded
    const { accessToken, refreshToken } = await generateAdminTokenPair({
      adminId: admin.id,
      email: admin.email,
      role: admin.role,
      name: admin.name,
    });

    // Store refresh token in database
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // 7 days

    await prisma.adminRefreshToken.create({
      data: {
        token: hashAdminRefreshToken(refreshToken),
        adminId: admin.id,
        expiresAt,
      },
    });

    // Update last login
    await prisma.adminUser.update({
      where: { id: admin.id },
      data: { lastLoginAt: new Date() },
    });

    // Create response with HTTP-only cookies
    const response = NextResponse.json({
      success: true,
      user: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        avatar: admin.avatar,
      },
    });

    // Set secure cookies
    const isProduction = process.env.NODE_ENV === 'production';

    response.cookies.set('admin_access_token', accessToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      maxAge: 15 * 60, // 15 minutes
      path: '/',
    });

    response.cookies.set('admin_refresh_token', refreshToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60, // 7 days
      path: '/',
    });

    // Mark admin browser as internal staff so Meta Pixel, GA4 & PostHog exclude owner visits
    response.cookies.set('minsah_staff', '1', {
      httpOnly: false,
      secure: isProduction,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60, // 7 days
      path: '/',
    });

    return response;
  } catch (error) {
    console.error('Admin login error:', error);
    return NextResponse.json(
      { error: 'An unexpected error occurred' },
      { status: 500 },
    );
  }
}
