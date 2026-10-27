import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Couple's page photos are shrunk to under 3 MB in the browser, then sent through a server action
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
};

export default nextConfig;
