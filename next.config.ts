import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // AGENTS.md is ours. Without these two, `next dev` writes its own blocks into it.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
