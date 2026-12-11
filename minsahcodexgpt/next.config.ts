import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  cacheHandler: path.join(__dirname, "lib/cache/nextjs-redis-handler.cjs"),
  cacheMaxMemorySize: 0,
  outputFileTracingRoot: path.join(__dirname),
  serverExternalPackages: ["bullmq", "ioredis", "minio", "posthog-node"],
  devIndicators: false,
  transpilePackages: [
    "@headlessui/react",
    "lucide-react",
  ],

  // ✅ compress: true — gzip/brotli compression চালু (bandwidth কমাবে)
  compress: true,

  images: {
    remotePatterns: [
      { protocol: "https", hostname: "minsahbeauty.cloud" },
      { protocol: "https", hostname: "minio.minsahbeauty.cloud" },
      { protocol: "https", hostname: "storage.minsahbeauty.cloud" },
      { protocol: "http",  hostname: "minio",     port: "9000" },
      { protocol: "http",  hostname: "localhost",  port: "9000" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      { protocol: "https", hostname: "graph.facebook.com" },
      { protocol: "https", hostname: "platform-lookaside.fbsbx.com" },
      { protocol: "https", hostname: "placehold.co" },
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "res.cloudinary.com" },
    ],
    // ✅ avif + webp — modern formats, file size ছোট হবে
    formats: ["image/avif", "image/webp"],
    qualities: [60, 72, 75, 80, 82, 88],
    // ✅ 30 days cache (2592000s) — আগে ছিল 31 days, request অনুযায়ী 30 days
    minimumCacheTTL: 2592000,
    // ✅ Mobile-first deviceSizes — 390 (iPhone) যোগ হয়েছে, unnecessary বড় sizes কমেছে
    deviceSizes: [390, 640, 750, 828, 1080, 1200, 1920, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  },

  // NEXT_PUBLIC_* values are read from the deployment environment.
  // Bridge lowercase/non-prefixed `whatsapp=` env var safely without hardcoding any number.
  env: {
    NEXT_PUBLIC_WHATSAPP_NUMBER:
      process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ||
      process.env.NEXT_PUBLIC_WHATSAPP ||
      process.env.WHATSAPP_NUMBER ||
      process.env.WHATSAPP ||
      process.env.whatsapp ||
      "",
  },

  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
    optimizePackageImports: ["lucide-react"],
    // ✅ optimizeCss: true — render-blocking CSS chunk কমাবে, CLS ও FCP উন্নতি
    optimizeCss: true,
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-DNS-Prefetch-Control",    value: "on" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options",    value: "nosniff" },
          { key: "X-Frame-Options",           value: "DENY" },
          { key: "X-XSS-Protection",          value: "1; mode=block" },
          { key: "Referrer-Policy",           value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy",        value: "camera=(), microphone=(self), geolocation=(self), interest-cohort=()" },
        ],
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        source: "/checkout",
        headers: [{ key: "Cache-Control", value: "no-store, no-cache, must-revalidate" }],
      },
      {
        source: "/checkout/:path*",
        headers: [{ key: "Cache-Control", value: "no-store, no-cache, must-revalidate" }],
      },
      {
        source: "/account",
        headers: [{ key: "Cache-Control", value: "private, no-store, no-cache, must-revalidate" }],
      },
      {
        source: "/account/:path*",
        headers: [{ key: "Cache-Control", value: "private, no-store, no-cache, must-revalidate" }],
      },
      {
        source: "/login",
        headers: [{ key: "Cache-Control", value: "private, no-store, no-cache, must-revalidate" }],
      },
      {
        source: "/register",
        headers: [{ key: "Cache-Control", value: "private, no-store, no-cache, must-revalidate" }],
      },
      {
        source: "/logout",
        headers: [{ key: "Cache-Control", value: "private, no-store, no-cache, must-revalidate" }],
      },
    ];
  },

  // Prevent 308 redirects on PostHog /ingest/e/ and /ingest/flags/ endpoints
  skipTrailingSlashRedirect: true,

  async redirects() {
    return [
      {
        source: "/admin",
        destination: "/admin/login",
        permanent: false,
        missing: [{ type: "cookie", key: "admin_access_token" }],
      },
    ];
  },

  logging: { fetches: { fullUrl: process.env.NODE_ENV === "development" } },
  turbopack: {},

  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = { ...config.resolve.fallback, fs: false, net: false, tls: false };
    }
    return config;
  },
};

export default nextConfig;
