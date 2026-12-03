const isProduction = process.env.NODE_ENV === 'production';
const defaultDistDir =
  process.env.NODE_ENV === 'development' ? '.next-dev' : '.next';
const distDir = process.env.NEXT_DIST_DIR?.trim() || defaultDistDir;

function extractOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    return new URL(rawUrl.trim()).origin;
  } catch {
    return '';
  }
}

const apiOrigins = Array.from(
  new Set(
    [
      extractOrigin(process.env.NEXT_PUBLIC_API_URL),
      extractOrigin(process.env.NEXT_PUBLIC_ADMIN_API_URL),
      !isProduction ? 'http://localhost:8000' : '',
      !isProduction ? 'http://127.0.0.1:8000' : '',
    ].filter(Boolean),
  ),
);

// Report-only CSP calibrated to current frontend functionality:
// - 'unsafe-inline' on script-src is required temporarily for the theme pre-paint
//   inline script in app/layout.tsx and Next.js App Router hydration scripts until
//   nonce-based CSP middleware is introduced.
// - 'unsafe-eval' is permitted only in development for Next.js Fast Refresh.
// - 'unsafe-inline' on style-src supports React inline styles and Next.js CSS.
// - blob: and data: on img-src support local upload previews and inline assets.
// - No external report-uri/report-to endpoint is configured yet.
const scriptSrc = isProduction
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
const connectSrc = [
  "'self'",
  ...apiOrigins,
  ...(!isProduction ? ['ws:', 'wss:'] : []),
].join(' ');
const imgSrc = ["'self'", 'data:', 'blob:', ...apiOrigins].join(' ');

const contentSecurityPolicyReportOnly = [
  "default-src 'self'",
  scriptSrc,
  "style-src 'self' 'unsafe-inline'",
  `img-src ${imgSrc}`,
  "font-src 'self' data:",
  `connect-src ${connectSrc}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const enableHsts =
  isProduction &&
  (process.env.ENABLE_HSTS === 'true' ||
    apiOrigins.some((origin) => origin.startsWith('https://')));

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Content-Security-Policy-Report-Only',
    value: contentSecurityPolicyReportOnly,
  },
  ...(enableHsts
    ? [
        {
          // Intentionally omits includeSubDomains and preload until all
          // subdomains are confirmed HTTPS-ready.
          key: 'Strict-Transport-Security',
          value: 'max-age=31536000',
        },
      ]
    : []),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
