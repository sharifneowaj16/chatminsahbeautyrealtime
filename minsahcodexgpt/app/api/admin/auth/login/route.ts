import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { verifyPassword } from '@/lib/auth/password';
import { generateAdminTokenPair } from '@/lib/auth/jwt';
import { checkRateLimit } from '@/lib/cache/redis';
import { hashAdminRefreshToken } from '@/lib/auth/admin-refresh-token';
import { getTrustedClientIp } from '@/lib/security/client-ip';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, password } = body;

    // Validate input
    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required' },
        { status: 400 }
      );
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Rate limiting - per trusted IP and per email (15-minute window)
    const ip = getTrustedClientIp(request);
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
        }
      );
    }

    // Find admin user
    const admin = await prisma.adminUser.findUnique({
      where: { email: normalizedEmail },
    });

    if (!admin) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    if (admin.status !== 'ACTIVE') {
      return NextResponse.json(
        { error: 'Your account has been suspended' },
        { status: 403 }
      );
    }

    // Verify password
    const isValid = await verifyPassword(password, admin.passwordHash);

    if (!isValid) {
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    // Generate tokens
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
      { status: 500 }
    );
  }
}
