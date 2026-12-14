import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [{ source: "/defis", destination: "/stats", permanent: false }];
  },
};

export default nextConfig;
