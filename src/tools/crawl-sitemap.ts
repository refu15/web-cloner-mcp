import path from "path";
import fs from "fs/promises";
import { browserManager } from "../lib/browser";
import { previewServer } from "../lib/preview";
import { CONFIG } from "../config";
import type { SitemapPage, SitemapResult, SitemapTreeNode } from "../lib/types";

function urlToSlug(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/\./g, "-");
  } catch {
    return "unknown";
  }
}

function guessPageType(
  url: string,
  depth: number,
  childCount: number
): SitemapPage["type"] {
  if (depth === 0) return "top";
  const pathname = new URL(url).pathname.toLowerCase();
  if (
    pathname.includes("contact") ||
    pathname.includes("inquiry") ||
    pathname.includes("form")
  )
    return "form";
  if (childCount > 3) return "list";
  if (depth >= 2) return "detail";
  return "other";
}

function buildTree(
  pages: SitemapPage[],
  rootUrl: string
): SitemapTreeNode {
  const pageMap = new Map<string, SitemapPage>();
  for (const p of pages) pageMap.set(p.url, p);

  function build(url: string, visited: Set<string>): SitemapTreeNode {
    const page = pageMap.get(url);
    visited.add(url);
    const children = (page?.children || [])
      .filter((c) => !visited.has(c) && pageMap.has(c))
      .map((c) => build(c, visited));
    return {
      url,
      title: page?.title || url,
      children,
    };
  }

  return build(rootUrl, new Set());
}

export async function crawlSitemap(params: {
  url: string;
  maxDepth?: number;
  maxPages?: number;
}): Promise<{ result: SitemapResult; previewUrl: string }> {
  const { url } = params;
  const maxDepth = params.maxDepth ?? CONFIG.crawl.maxDepth;
  const maxPages = params.maxPages ?? CONFIG.crawl.maxPages;

  const origin = new URL(url).origin;
  const projectName = urlToSlug(url);
  const outputDir = path.join(CONFIG.outputDir, projectName);
  await fs.mkdir(outputDir, { recursive: true });

  const visited = new Map<string, SitemapPage>();
  const queue: Array<{ url: string; depth: number }> = [{ url, depth: 0 }];

  const browser = await browserManager.getBrowser();

  while (queue.length > 0 && visited.size < maxPages) {
    const item = queue.shift()!;
    if (visited.has(item.url) || item.depth > maxDepth) continue;

    try {
      const page = await browser.newPage();
      try {
        await page.goto(item.url, {
          waitUntil: CONFIG.crawl.waitUntil,
          timeout: CONFIG.crawl.timeout,
        });

        const title = await page.title();
        const links = await browserManager.extractLinks(page, origin);

        const sitemapPage: SitemapPage = {
          url: item.url,
          title,
          depth: item.depth,
          type: guessPageType(item.url, item.depth, links.length),
          children: links,
        };

        visited.set(item.url, sitemapPage);

        for (const link of links) {
          if (!visited.has(link)) {
            queue.push({ url: link, depth: item.depth + 1 });
          }
        }
      } finally {
        await page.close();
      }
    } catch (err) {
      // Page load failed — skip and continue
      visited.set(item.url, {
        url: item.url,
        title: `[Error] ${(err as Error).message}`,
        depth: item.depth,
        type: "other",
        children: [],
      });
    }
  }

  const pages = Array.from(visited.values());
  const tree = buildTree(pages, url);

  const result: SitemapResult = {
    projectName,
    baseUrl: url,
    crawledAt: new Date().toISOString(),
    pages,
    totalPages: pages.length,
    tree,
  };

  // Save to file
  const sitemapPath = path.join(outputDir, "sitemap.json");
  await fs.writeFile(sitemapPath, JSON.stringify(result, null, 2), "utf-8");

  // Launch preview
  const previewUrl = await previewServer.startPreview(
    "sitemap",
    result as unknown as Record<string, unknown>,
    outputDir
  );

  return { result, previewUrl };
}
