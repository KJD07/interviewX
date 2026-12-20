/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    // Non-versioned public assets reused across visits and interviews.
    const assetHeaders = [{ key: "Cache-Control", value: "public, max-age=86400" }];
    return [
      { source: "/models/:path*", headers: assetHeaders },
      { source: "/videos/:path*", headers: assetHeaders },
      { source: "/enterprise/:file.mp4", headers: assetHeaders },
      { source: "/enterprise/:file.jpg", headers: assetHeaders },
      {
        source: "/:path*",
        headers: [
          // No page of this app is meant to be embedded on another site.
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      { source: "/career", destination: "/", permanent: true },
      { source: "/careers", destination: "/", permanent: true },
      { source: "/enterprise/partner", destination: "/partner", permanent: true },
      { source: "/solutions/ai-technical-interviews", destination: "/blogs/ai-technical-interview", permanent: true },
      { source: "/solutions/ai-coding-interviews", destination: "/blogs/ai-coding-interview", permanent: true },
      { source: "/solutions/interview-proctoring", destination: "/blogs/interview-proctoring", permanent: true },
    ];
  },
  onDemandEntries: {
    // Keep compiled pages in memory longer so switching between the
    // handful of sidebar routes (dashboard/companies/skills/progress)
    // doesn't force a recompile each time.
    maxInactiveAge: 60 * 60 * 1000,
    pagesBufferLength: 10,
  },
};

module.exports = nextConfig;
