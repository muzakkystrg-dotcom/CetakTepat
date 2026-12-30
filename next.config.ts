import { resolve } from "node:path";
import type { NextConfig } from "next";

const isCloudflareBuild = process.env.OPENNEXT_CLOUDFLARE === "1";

const nextConfig: NextConfig = {
  serverExternalPackages: isCloudflareBuild
    ? ["pdfjs-dist", "pdf-lib"]
    : ["@libsql/client", "pdfjs-dist", "pdf-lib"],
  ...(isCloudflareBuild ? { images: { unoptimized: true } } : {}),
  webpack(config, { dev }) {
    if (isCloudflareBuild) {
      config.cache = false;
      const d1DriverPath = resolve(process.cwd(), "src/db/d1.ts");
      config.resolve = config.resolve ?? {};
      config.resolve.alias = {
        ...config.resolve.alias,
        "@/db/driver": d1DriverPath,
        [resolve(process.cwd(), "src/db/driver")]: d1DriverPath,
        [resolve(process.cwd(), "src/db/driver.ts")]: d1DriverPath,
      };
    }

    if (dev) {
      const existing = config.watchOptions?.ignored;
      const dbGlobs = ["**/data/**", "**/*.db*"];
      const ignored =
        existing instanceof RegExp
          ? new RegExp(`${existing.source}|[/\\\\]data[/\\\\]|\\.db`, existing.flags)
          : Array.isArray(existing)
            ? [...existing, ...dbGlobs]
            : typeof existing === "string" && existing.length > 0
              ? [existing, ...dbGlobs]
              : dbGlobs;

      config.watchOptions = {
        ...config.watchOptions,
        ignored,
      };
    }
    return config;
  },
};

export default nextConfig;
