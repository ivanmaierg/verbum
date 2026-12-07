// The security headers of every response of the site. This module is the
// one source: next.config.ts sends them on every path.

import { SANDBOX_HOST_SUFFIX } from "./config";

// The only place the page connects to, besides its own origin: the terminal
// WebSocket of a sandbox.
export const PRODUCTION_CONNECT_SOURCE = `wss://*${SANDBOX_HOST_SUFFIX}`;

// contentSecurityPolicy — everything is refused, then the page gets what it
// needs: its own script and style, and a connection to `connectSources`.
// No eval, no third-party origin, no frame in either direction (the terminal
// is drawn by the page itself, not in a frame).
//
// Inline scripts: Next.js writes the data of a prerendered page into the
// HTML as inline scripts. The policy allows exactly those, by their SHA-256
// (`scriptHashes`, computed by scripts/build.mjs from the built pages). It
// has no 'unsafe-inline' and no nonce: a nonce would make every page render
// on the server for each request, and the pages must stay static.
export function contentSecurityPolicy(connectSources: ReadonlyArray<string>, scriptHashes: ReadonlyArray<string> = []): string {
  return [
    "default-src 'none'",
    ["script-src 'self'", ...scriptHashes.map((hash) => `'${hash}'`)].join(" "),
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${connectSources.join(" ")}`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "manifest-src 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}

export function securityHeaders(
  connectSources: ReadonlyArray<string> = [PRODUCTION_CONNECT_SOURCE],
  scriptHashes: ReadonlyArray<string> = [],
): Record<string, string> {
  return {
    "Content-Security-Policy": contentSecurityPolicy(connectSources, scriptHashes),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy":
      "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), clipboard-write=(self), display-capture=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  };
}
