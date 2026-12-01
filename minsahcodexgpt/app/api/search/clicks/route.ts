import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getAuthenticatedUserId } from '@/lib/auth/session';
import { requireAdminPermission } from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import {
  attachTrackingCookies,
  buildTrackingIdentity,
  enforceClickRateLimits,
  findActiveClickableProduct,
  isDuplicateClick,
  recordValidatedSearchClick,
  sanitizeClickPayload,
  type PublicClickTrackingPayload,
} from '@/lib/search/click-tracking';

// ========================================
// TRACK SEARCH RESULT CLICK
// ========================================
export async function POST(request: NextRequest) {
  const identity = buildTrackingIdentity(request);

  try {
    const body = (await request.json()) as PublicClickTrackingPayload;
    const sanitized = sanitizeClickPayload(body);

    if (!sanitized.ok) {
      const response = NextResponse.json(
        { success: false, error: sanitized.error },
        { status: sanitized.status }
      );
      attachTrackingCookies(response, identity);
      return response;
    }

    const rateLimit = await enforceClickRateLimits(identity);
    if (!rateLimit.ok) {
      const response = NextResponse.json(
        {
          success: false,
          error: rateLimit.error,
          retryAfter: rateLimit.retryAfter,
        },
        {
          status: rateLimit.status,
          headers: { 'Retry-After': rateLimit.retryAfter.toString() },
        }
      );
      attachTrackingCookies(response, identity);
      return response;
    }

    const click = sanitized.value;

    const activeProduct = await findActiveClickableProduct(click.productId);
    if (!activeProduct) {
      const response = NextResponse.json(
        { success: false, error: 'Invalid or inactive productId' },
        { status: 400 }
      );
      attachTrackingCookies(response, identity);
      return response;
    }

    const userId = await getAuthenticatedUserId(request);

    const duplicate = await isDuplicateClick({
      query: click.query,
      productId: click.productId,
      userId,
      deviceIdHash: identity.deviceIdHash,
      sessionIdHash: identity.sessionIdHash,
    });

    if (duplicate) {
      const response = NextResponse.json({
        success: true,
        deduped: true,
        message: 'Duplicate click ignored',
        data: { query: click.query, productId: click.productId, position: click.position },
      });
      attachTrackingCookies(response, identity);
      return response;
    }

    await recordValidatedSearchClick({
      click,
      userId,
      identity,
    });

    const response = NextResponse.json({
      success: true,
      message: 'Click tracked successfully',
      data: {
        query: click.query,
        productId: click.productId,
        position: click.position,
        resultCount: click.resultCount,
        deduped: false,
      },
    });
    attachTrackingCookies(response, identity);
    return response;
  } catch (error: any) {
    console.error('❌ Click tracking error:', error);
    const response = NextResponse.json(
      { success: false, error: 'Click tracking failed', message: error.message },
      { status: 500 }
    );
    attachTrackingCookies(response, identity);
    return response;
  }
}

// ========================================
// GET CLICK-THROUGH RATE (CTR) ANALYTICS
// ========================================
export async function GET(request: NextRequest) {
  const { response } = await requireAdminPermission(
    request,
    ADMIN_PERMISSIONS.ANALYTICS_VIEW,
    { message: 'Search click analytics are restricted to admin users with analytics access.' }
  );
  if (response) return response;

  try {
    const searchParams = request.nextUrl.searchParams;
    const query = searchParams.get('query');
    const productId = searchParams.get('productId');
    const parsedLimit = Number.parseInt(searchParams.get('limit') || '20', 10);
    const limit = Math.max(1, Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 20, 100));

    if (!query && !productId) {
      const topMetrics = await prisma.searchClickMetrics.groupBy({
        by: ['query'],
        _sum: { clicks: true, conversions: true, revenue: true },
        _count: { productId: true },
        orderBy: { _sum: { clicks: 'desc' } },
        take: limit,
      });

      return NextResponse.json({
        success: true,
        type: 'top_queries',
        data: topMetrics.map((m) => ({
          query: m.query,
          uniqueProductsClicked: m._count.productId,
          totalClicks: m._sum.clicks ?? 0,
          totalConversions: m._sum.conversions ?? 0,
          totalRevenue: m._sum.revenue ?? 0,
        })),
      });
    }

    if (query) {
      const queryMetrics = await prisma.searchClickMetrics.findMany({
        where: { query: query.toLowerCase().trim() },
        orderBy: { clicks: 'desc' },
        take: limit,
        include: {
          product: {
            select: { id: true, name: true, slug: true, price: true },
          },
        },
      });

      const totalClicks = queryMetrics.reduce((sum, m) => sum + m.clicks, 0);
      const avgResultCount = queryMetrics[0]?.resultCount ?? 1;
      const ctr = avgResultCount > 0 ? (totalClicks / avgResultCount) * 100 : 0;

      return NextResponse.json({
        success: true,
        type: 'query_metrics',
        query,
        metrics: {
          totalClicks,
          uniqueProductsClicked: queryMetrics.length,
          avgResultCount,
          ctr: Math.round(ctr * 100) / 100,
          topClickedProducts: queryMetrics.map((m) => ({
            productId: m.productId,
            productName: m.product?.name,
            productSlug: m.product?.slug,
            clicks: m.clicks,
            conversions: m.conversions,
            revenue: m.revenue,
            avgPosition: m.avgPosition,
          })),
        },
      });
    }

    if (productId) {
      const productMetrics = await prisma.searchClickMetrics.findMany({
        where: { productId },
        orderBy: { clicks: 'desc' },
        take: limit,
      });

      const totalClicks = productMetrics.reduce((sum, m) => sum + m.clicks, 0);
      const totalConversions = productMetrics.reduce((sum, m) => sum + m.conversions, 0);
      const conversionRate = totalClicks > 0 ? (totalConversions / totalClicks) * 100 : 0;

      return NextResponse.json({
        success: true,
        type: 'product_metrics',
        productId,
        metrics: {
          totalClicks,
          totalConversions,
          conversionRate: Math.round(conversionRate * 100) / 100,
          queriesThatLeadHere: productMetrics.map((m) => ({
            query: m.query,
            clicks: m.clicks,
            conversions: m.conversions,
            avgPosition: m.avgPosition,
          })),
        },
      });
    }

    return NextResponse.json(
      { success: false, error: 'Provide query or productId parameter' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('❌ CTR analytics error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch analytics', message: error.message },
      { status: 500 }
    );
  }
}

// ========================================
// PUBLIC CONVERSION UPDATE REMOVED
// ========================================
export async function PUT() {
  return NextResponse.json(
    {
      success: false,
      error: 'Public search conversion updates are disabled. Search conversions are attributed only by verified order/payment flows.',
      code: 'SEARCH_CONVERSION_CLIENT_UPDATE_DISABLED',
    },
    { status: 410 }
  );
}
