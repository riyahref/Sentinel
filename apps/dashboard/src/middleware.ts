import { NextRequest, NextResponse } from "next/server";

/**
 * Only scripts with this response's nonce may run, so injected markup can't. Next.js reads the nonce
 * from the request header and adds it to its own scripts, which needs pages rendered per request.
 */
export function middleware(request: NextRequest) {
  // Development needs eval for hot reload.
  if (process.env.NODE_ENV !== "production") {
    return NextResponse.next();
  }
  const nonce = btoa(crypto.randomUUID());
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    // Charts set style attributes, which can't carry a nonce.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: ["/((?!v1/|socket.io|_next/static|_next/image|favicon.ico).*)"],
};
