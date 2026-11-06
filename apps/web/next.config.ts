import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

// Cache Components is off: almost every page is per-user and per-org, rendered at request time.
const nextConfig: NextConfig = {
  transpilePackages: ["@bitacora/actions", "@bitacora/agents", "@bitacora/billing", "@bitacora/db", "@bitacora/maintenance", "@bitacora/photo-reader"],
  // The spreadsheet importer sends up to 5,000 rows to a server action.
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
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
