import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Headless Chromium for /api/capture and /api/render must stay outside the bundle.
  serverExternalPackages: ['@sparticuz/chromium', 'playwright-core'],
  outputFileTracingIncludes: {
    '/api/capture': ['./node_modules/@sparticuz/chromium/bin/**'],
    '/api/render': ['./node_modules/@sparticuz/chromium/bin/**'],
    '/api/health': ['./node_modules/@sparticuz/chromium/bin/**'],
  },
  // Keep the 60 MB of model weights and demo assets out of every serverless function.
  outputFileTracingExcludes: {
    '*': ['./public/models/**', './public/demo/**', './public/demo-sites/**', './public/ort/**'],
  },
  async headers() {
    return [
      {
        source: '/models/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/ort/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

export default nextConfig;
