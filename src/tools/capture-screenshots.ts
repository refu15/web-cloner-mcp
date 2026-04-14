import path from "path";
import fs from "fs/promises";
import { browserManager } from "../lib/browser";
import { previewServer } from "../lib/preview";
import { CONFIG } from "../config";
import type { SitemapResult } from "../lib/types";

export interface ScreenshotEntry {
  /** 相対パス（screenshots/以下） */
  path: string;
  page: string;
  url: string;
  viewport: string;
  width: number;
  height: number;
  fileSize: number;
}

export interface CaptureResult {
  projectName: string;
  images: ScreenshotEntry[];
  totalImages: number;
  previewUrl: string;
}

const DEFAULT_VIEWPORTS = [
  { label: "SP", width: 375, height: 812 },
  { label: "Tablet", width: 768, height: 1024 },
  { label: "PC", width: 1440, height: 900 },
];

function parseViewport(v: string): { label: string; width: number; height: number } {
  const [w, h] = v.split("x").map(Number);
  if (!w || !h) throw new Error(`Invalid viewport: ${v}`);
  const label = w <= 480 ? "SP" : w <= 1024 ? "Tablet" : "PC";
  return { label, width: w, height: h };
}

export async function captureScreenshots(params: {
  projectName: string;
  viewports?: string[];
}): Promise<CaptureResult> {
  const { projectName } = params;
  const viewports = params.viewports
    ? params.viewports.map(parseViewport)
    : DEFAULT_VIEWPORTS;

  const projectDir = path.join(CONFIG.outputDir, projectName);
  const screenshotDir = path.join(projectDir, "screenshots");
  await fs.mkdir(screenshotDir, { recursive: true });

  // サイトマップ読み込み
  const sitemapPath = path.join(projectDir, "sitemap.json");
  const sitemapData = JSON.parse(
    await fs.readFile(sitemapPath, "utf-8")
  ) as SitemapResult;

  const images: ScreenshotEntry[] = [];

  for (const page of sitemapData.pages) {
    for (const vp of viewports) {
      const slug = urlToSlug(page.url, sitemapData.baseUrl);
      const filename = `${slug}_${vp.width}x${vp.height}.png`;
      const filePath = path.join(screenshotDir, filename);

      try {
        const buffer = await browserManager.screenshot(page.url, {
          width: vp.width,
          height: vp.height,
        });

        await fs.writeFile(filePath, buffer);

        images.push({
          path: filename,
          page: page.title || page.url,
          url: page.url,
          viewport: `${vp.label} (${vp.width}x${vp.height})`,
          width: vp.width,
          height: vp.height,
          fileSize: buffer.length,
        });
      } catch (err) {
        // スクショ失敗はスキップして継続
        images.push({
          path: "",
          page: `[Error] ${page.title || page.url}: ${(err as Error).message}`,
          url: page.url,
          viewport: `${vp.label} (${vp.width}x${vp.height})`,
          width: vp.width,
          height: vp.height,
          fileSize: 0,
        });
      }
    }
  }

  // プレビュー起動
  const previewUrl = await previewServer.startPreview(
    "gallery",
    {
      projectName,
      images: images.filter((i) => i.path !== ""),
      totalImages: images.filter((i) => i.path !== "").length,
      errors: images.filter((i) => i.path === "").length,
    },
    screenshotDir
  );

  return {
    projectName,
    images,
    totalImages: images.filter((i) => i.path !== "").length,
    previewUrl,
  };
}

function urlToSlug(url: string, baseUrl: string): string {
  try {
    const u = new URL(url);
    let pathname = u.pathname;
    if (pathname === "/" || pathname === "") return "index";
    pathname = pathname.replace(/^\//, "").replace(/\/$/, "");
    pathname = pathname.replace(/\//g, "-");
    pathname = pathname.replace(/[^a-zA-Z0-9\-_]/g, "_");
    return pathname;
  } catch {
    return "page-" + Buffer.from(url).toString("base64url").slice(0, 20);
  }
}
