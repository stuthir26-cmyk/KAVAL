import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The in-cluster container (deploy/finale/Dockerfile) needs a self-contained server.
  ...(process.env.KAVAL_STANDALONE ? { output: "standalone" as const } : {}),
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Hide the on-screen dev indicator; compile and runtime errors still show.
  devIndicators: false,
  // KAVAL_APP=atlas deploys only the Atlas Travel site and its ops API (a separate app).
  async redirects() {
    if (process.env.KAVAL_APP !== "atlas") return [];
    return ["/", "/workspace", "/oncall", "/login", "/recovery"].map((source) => ({ source, destination: "/atlas", permanent: false }));
  },
};

export default nextConfig;
