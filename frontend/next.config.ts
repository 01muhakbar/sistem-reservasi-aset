import type { NextConfig } from "next";
import path from "path";

const backendInternalUrl = (
  process.env.BACKEND_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:5000'
).replace(/\/+$/, '');

const isUnifiedServer = process.env.UNIFIED_SERVER === 'true';

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.resolve(__dirname),
  ...(isUnifiedServer ? { experimental: { cpus: 1 } } : {}),
  async rewrites() {
    if (isUnifiedServer) {
      return [];
    }
    return [
      {
        source: '/uploads/:path*',
        destination: `${backendInternalUrl}/uploads/:path*`
      }
    ];
  }
};

export default nextConfig;
