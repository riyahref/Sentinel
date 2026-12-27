// Read when the dashboard is built, because Next.js stores rewrites in the build output.
const apiBase = process.env.API_INTERNAL_URL || "http://localhost:3000";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Socket.IO asks for /socket.io/ with the slash. A redirect would break its WebSocket connection.
  skipTrailingSlashRedirect: true,
  // Browsers only ever talk to the dashboard's origin. In production nginx answers these paths itself.
  async rewrites() {
    return [
      { source: "/v1/:path*", destination: `${apiBase}/v1/:path*` },
      // First, because the pattern below also matches it and would drop the slash that Socket.IO needs.
      { source: "/socket.io/", destination: `${apiBase}/socket.io/` },
      { source: "/socket.io/:path*", destination: `${apiBase}/socket.io/:path*` },
    ];
  },
};

module.exports = nextConfig;
