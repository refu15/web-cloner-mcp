import path from "path";

export const CONFIG = {
  outputDir: path.resolve(__dirname, "..", "output"),
  preview: {
    port: 3456,
    liveSitePort: 3457,
    securityTestPort: 3458,
  },
  crawl: {
    maxDepth: 5,
    maxPages: 100,
    timeout: 30000,
    waitUntil: "networkidle" as const,
  },
} as const;
