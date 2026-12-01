import type { NextConfig } from "next";

const backendInternalUrl = (
  process.env.BACKEND_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:5000'
).replace(/\/+$/, '');

const isUnifiedServer = process.env.UNIFIED_SERVER === 'true';

const nextConfig: NextConfig = {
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
