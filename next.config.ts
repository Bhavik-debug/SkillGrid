import type { NextConfig } from "next";

// The Content-Security-Policy needs a per-request nonce, so it is set in proxy.ts.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  // Browsers ignore this over plain http, so local development is unaffected.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  // Lets a second build or dev server (end-to-end tests) run beside a normal one.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
  experimental: {
    // Keeps `next dev` from adding standing upgrade instructions for coding agents to AGENTS.md.
    agentUpgrade: false,
    serverActions: {
      // Resumes may be 5 MB; the rest is room for the form around the file.
      bodySizeLimit: "6mb",
    },
  },
  // pdf-parse (pdfjs-dist) resolves its worker script relative to its own
  // file location at runtime; bundling it into a Turbopack/webpack chunk
  // breaks that resolution ("Cannot find ... pdf.worker.mjs"). Keeping it
  // external lets Node's normal require() resolution find it.
  // @napi-rs/canvas is a native addon pdf-parse/worker uses to polyfill
  // DOMMatrix/Path2D/ImageData; it can't be bundled either.
  serverExternalPackages: ["pdf-parse", "@napi-rs/canvas"],
};

export default nextConfig;
