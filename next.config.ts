import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["libxml2-wasm"],
  outputFileTracingIncludes: { "/company/*/bookings/*/invoice": ["./node_modules/libxml2-wasm/lib/**/*"] },
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
  async redirects() {
    return [{ source: "/impressum", destination: "https://event-yoga.com/impressum/", permanent: true }];
  },
  async headers() {
    return ["/tickets", "/booking/manage", "/booking/payment/:path*", "/email/:path*"].map((source) => ({ source, headers: [
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "Cache-Control", value: "private, no-store" },
      { key: "X-Frame-Options", value: "DENY" },
    ] }));
  },
  distDir: process.env.NEXT_BUILD_DIR || ".next",
};

export default nextConfig;
