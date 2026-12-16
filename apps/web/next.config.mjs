/** @type {import('next').NextConfig} */
// Baseline security headers. No Content-Security-Policy yet: the app loads Google
// Fonts, CARTO map tiles and a Socket.IO connection to a configurable API origin,
// so a CSP needs testing against a real deployment before it can be trusted.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Geolocation stays available to this origin: checkout pin and the rider screen need it.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
];
const nextConfig = {
  transpilePackages: ["@relay/shared"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};
export default nextConfig;
