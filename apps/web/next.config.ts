import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

// Cache Components is off: almost every page is per-user and per-org, rendered at request time.
const nextConfig: NextConfig = {
  transpilePackages: ["@bitacora/billing", "@bitacora/db"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
