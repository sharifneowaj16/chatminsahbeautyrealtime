import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { redis } from '@/lib/cache/redis';
import { createLogger } from '@/lib/logger';
import { getVerifiedAdmin } from '@/lib/auth/admin-request';

export const dynamic = 'force-dynamic';

const logger = createLogger('health');

interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  uptime: number;
  environment: string;
  version: string;
  services: {
    database: ServiceHealth;
    redis: ServiceHealth;
    minio: ServiceHealth;
  };
}

interface ServiceHealth {
  status: 'healthy' | 'unhealthy';
  latency?: number;
  error?: string;
}

function hasValidHealthMonitorToken(request: NextRequest): boolean {
  const configuredToken = process.env.HEALTH_CHECK_TOKEN?.trim();
  if (!configuredToken) return false;

  const authHeader = request.headers.get('authorization')?.trim() || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerToken = request.headers.get('x-health-token')?.trim() || '';
  const candidate = bearer || headerToken;
  if (!candidate) return false;

  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(configuredToken, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function isAuthorizedForDetailedHealth(request: NextRequest): Promise<boolean> {
  if (hasValidHealthMonitorToken(request)) return true;
  if (!request.cookies.get('admin_access_token')?.value) return false;
  const admin = await getVerifiedAdmin(request).catch(() => null);
  return Boolean(admin);
}

async function checkDatabase(): Promise<ServiceHealth> {
  const start = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: 'healthy',
      latency: Date.now() - start,
    };
  } catch (error) {
    logger.error('Database health check failed', error);
    return {
      status: 'unhealthy',
      error: 'Service unavailable',
    };
  }
}

async function checkRedis(): Promise<ServiceHealth> {
  if (!redis) {
    return {
      status: 'unhealthy',
      error: 'Service unavailable',
    };
  }
  const start = Date.now();
  try {
    await redis.ping();
    return {
      status: 'healthy',
      latency: Date.now() - start,
    };
  } catch (error) {
    logger.error('Redis health check failed', error);
    return {
      status: 'unhealthy',
      error: 'Service unavailable',
    };
  }
}

async function checkMinio(): Promise<ServiceHealth> {
  const start = Date.now();
  try {
    const bucketName = process.env.MINIO_BUCKET_NAME || 'minsah-beauty';
    const { minio } = await import('@/lib/storage/minio');
    await minio.bucketExists(bucketName);
    return {
      status: 'healthy',
      latency: Date.now() - start,
    };
  } catch (error) {
    logger.error('MinIO health check failed', error);
    return {
      status: 'unhealthy',
      error: 'Service unavailable',
    };
  }
}

export async function GET(request: NextRequest) {
  const startTime = Date.now();
  const detailedAuthorized = await isAuthorizedForDetailedHealth(request);

  // Public health endpoint exposes ONLY minimal liveness status — never infra topology,
  // Redis/MinIO status, uptime, NODE_ENV, or package version.
  if (!detailedAuthorized) {
    const database = await checkDatabase();
    const ok = database.status === 'healthy';
    return NextResponse.json(
      { status: ok ? 'ok' : 'unavailable' },
      {
        status: ok ? 200 : 503,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  }

  // Detailed service diagnostics are strictly restricted to authenticated admins or HEALTH_CHECK_TOKEN monitors
  const [database, redisHealth, minioHealth] = await Promise.all([
    checkDatabase(),
    checkRedis(),
    checkMinio(),
  ]);

  const services = {
    database,
    redis: redisHealth,
    minio: minioHealth,
  };

  const unhealthyServices = Object.values(services).filter((s) => s.status === 'unhealthy');
  let overallStatus: 'healthy' | 'degraded' | 'unhealthy';

  if (unhealthyServices.length === 0) {
    overallStatus = 'healthy';
  } else if (unhealthyServices.length < Object.keys(services).length) {
    overallStatus = 'degraded';
  } else {
    overallStatus = 'unhealthy';
  }

  // Database being unhealthy means the app is unhealthy
  if (database.status === 'unhealthy') {
    overallStatus = 'unhealthy';
  }

  const healthCheck: HealthStatus = {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
    version: process.env.npm_package_version || '0.1.0',
    services,
  };

  const totalLatency = Date.now() - startTime;
  logger.debug('Health check completed', { status: overallStatus, latency: totalLatency });

  const statusCode = overallStatus === 'unhealthy' ? 503 : 200;

  return NextResponse.json(healthCheck, {
    status: statusCode,
    headers: { 'Cache-Control': 'no-store' },
  });
}

// HEAD request for simple liveness check
export async function HEAD() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return new NextResponse(null, { status: 200 });
  } catch {
    return new NextResponse(null, { status: 503 });
  }
}
