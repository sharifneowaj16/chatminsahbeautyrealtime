import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEPRECATION_DATE = '2026-04-04';
const REPLACEMENT_PATH = '/api/admin/inventory';

function deprecatedResponse(request: NextRequest) {
  // Security: return relative path only so internal proxy/container hostnames in request.url are never reflected
  const search = request.nextUrl?.search || '';
  const replacement = `${REPLACEMENT_PATH}${search}`;

  const response = NextResponse.json(
    {
      error: 'This inventory endpoint has been deprecated.',
      deprecatedAt: DEPRECATION_DATE,
      replacement,
      message: 'Use the admin inventory workspace endpoint instead.',
    },
    { status: 410 }
  );

  response.headers.set('X-Deprecated-Endpoint', REPLACEMENT_PATH);
  response.headers.set('Sunset', DEPRECATION_DATE);

  return response;
}

export async function GET(request: NextRequest) {
  return deprecatedResponse(request);
}

export async function PATCH(request: NextRequest) {
  return deprecatedResponse(request);
}
