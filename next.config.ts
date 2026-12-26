import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The in-cluster container (deploy/finale/Dockerfile) needs a self-contained server.
  ...(process.env.KAVAL_STANDALONE ? { output: "standalone" as const } : {}),
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Hide the on-screen dev indicator; compile and runtime errors still show.
  devIndicators: false,
};

export default nextConfig;
