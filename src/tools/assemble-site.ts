import path from "path";
import fs from "fs/promises";
import * as cheerio from "cheerio";
import express from "express";
import type { Server } from "http";
import { previewServer } from "../lib/preview";
import { CONFIG } from "../config";
import type { SitemapResult } from "../lib/types";

export type ImageStrategy = "original" | "placeholder" | "screenshot";

export interface AssembleResult {
  projectName: string;
  totalPages: number;
  imageStrategy: ImageStrategy;
  linksFixed: number;
  imagesProcessed: number;
  previewUrl: string;
}

export async function assembleSite(params: {
  projectName: string;
  imageStrategy?: ImageStrategy;
}): Promise<AssembleResult> {
  const { projectName } = params;
  const imageStrategy = params.imageStrategy ?? "original";

  const projectDir = path.join(CONFIG.outputDir, projectName);
  const wireframeDir = path.join(projectDir, "wireframes");
  const screenshotDir = path.join(projectDir, "screenshots");
  const distDir = path.join(projectDir, "dist");

  // distをクリーンアップして再作成
  await fs.rm(distDir, { recursive: true, force: true });
  await fs.mkdir(distDir, { recursive: true });

  // サイトマップ読み込み
  const sitemapPath = path.join(projectDir, "sitemap.json");
  const sitemapData = JSON.parse(
    await fs.readFile(sitemapPath, "utf-8")
  ) as SitemapResult;

  // ワイヤーフレームファイル一覧
  const wireframeFiles = await listHtmlFiles(wireframeDir);
  if (wireframeFiles.length === 0) {
    throw new Error(
      "ワイヤーフレームがありません。先に generate_wireframe を実行してください。"
    );
  }

  // URL→ファイル名のマッピング構築
  const urlToFile = buildUrlFileMap(sitemapData);

  let totalLinksFixed = 0;
  let totalImagesProcessed = 0;

  // 各HTMLファイルを処理してdistにコピー
  for (const file of wireframeFiles) {
    const filename = path.basename(file);
    let html = await fs.readFile(file, "utf-8");
    const $ = cheerio.load(html);

    // --- 1. ページ間リンクを相対パスに変換 ---
    const linksFixed = fixPageLinks($, urlToFile, sitemapData.baseUrl);
    totalLinksFixed += linksFixed;

    // --- 2. 画像戦略の適用 ---
    const imagesProcessed = await applyImageStrategy(
      $,
      imageStrategy,
      sitemapData.baseUrl,
      screenshotDir,
      distDir
    );
    totalImagesProcessed += imagesProcessed;

    // --- 3. ナビゲーション整合性の確保 ---
    ensureNavConsistency($, wireframeFiles, urlToFile);

    // dist に書き出し
    await fs.writeFile(path.join(distDir, filename), $.html(), "utf-8");
  }

  // CSSファイルもコピー
  const cssFiles = await listFiles(wireframeDir, ".css");
  for (const file of cssFiles) {
    const filename = path.basename(file);
    let css = await fs.readFile(file, "utf-8");

    // CSS内のURLも画像戦略に応じて変換
    if (imageStrategy === "placeholder") {
      css = css.replace(
        /url\(['"]?(https?:\/\/[^'")\s]+)['"]?\)/g,
        (match, url) => {
          return `url('data:image/svg+xml,${encodeURIComponent(placeholderSvg(200, 200))}')`;
        }
      );
    }

    await fs.writeFile(path.join(distDir, filename), css, "utf-8");
  }

  // screenshot戦略の場合、スクショ画像もコピー
  if (imageStrategy === "screenshot") {
    const imgDir = path.join(distDir, "images");
    await fs.mkdir(imgDir, { recursive: true });
    try {
      const screenshots = await listFiles(screenshotDir, ".png");
      for (const file of screenshots) {
        const filename = path.basename(file);
        await fs.copyFile(file, path.join(imgDir, filename));
      }
    } catch {
      // スクショがなくても継続
    }
  }

  // 404.htmlの生成
  await fs.writeFile(
    path.join(distDir, "404.html"),
    generate404Html(projectName),
    "utf-8"
  );

  // ライブプレビュー起動
  const { server, port } = await startLiveSite(distDir);
  const previewUrl = `http://localhost:${port}`;

  // openでブラウザ起動
  try {
    const open = (await import("open")).default;
    await open(previewUrl);
  } catch {
    // ブラウザ起動失敗は無視
  }

  // プレビューサーバーは閉じずにユーザー確認を待つ
  // （MCPサーバー終了時にcleanupされる）
  liveSiteServer = server;

  return {
    projectName,
    totalPages: wireframeFiles.length,
    imageStrategy,
    linksFixed: totalLinksFixed,
    imagesProcessed: totalImagesProcessed,
    previewUrl,
  };
}

// ライブサイトサーバーの参照保持（cleanup用）
let liveSiteServer: Server | null = null;

export function closeLiveSite(): void {
  if (liveSiteServer) {
    liveSiteServer.close();
    liveSiteServer = null;
  }
}

// === 内部関数 ===

/**
 * URL→ファイル名マッピング
 */
function buildUrlFileMap(sitemap: SitemapResult): Map<string, string> {
  const map = new Map<string, string>();
  for (const page of sitemap.pages) {
    const filename = urlToFilename(page.url, sitemap.baseUrl);
    map.set(page.url, filename);
    // クエリなし・末尾スラッシュありなし両方でマッチ
    try {
      const u = new URL(page.url);
      map.set(u.origin + u.pathname, filename);
      if (u.pathname.endsWith("/")) {
        map.set(u.origin + u.pathname.slice(0, -1), filename);
      } else {
        map.set(u.origin + u.pathname + "/", filename);
      }
    } catch { /* skip */ }
  }
  return map;
}

/**
 * ページ間リンクを相対パスに変換
 */
function fixPageLinks(
  $: cheerio.CheerioAPI,
  urlToFile: Map<string, string>,
  baseUrl: string
): number {
  let count = 0;
  const baseOrigin = new URL(baseUrl).origin;

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";

    // 同一ドメインの絶対URLを相対パスに変換
    if (href.startsWith(baseOrigin)) {
      const filename = urlToFile.get(href);
      if (filename) {
        $(el).attr("href", filename);
        count++;
      } else {
        // マッピングにない場合はURLのパス部分から推定
        try {
          const u = new URL(href);
          const guessFile = urlToFile.get(u.origin + u.pathname);
          if (guessFile) {
            $(el).attr("href", guessFile);
            count++;
          }
        } catch { /* skip */ }
      }
    }

    // 相対パスで / から始まるもの
    if (href.startsWith("/") && !href.startsWith("//")) {
      const fullUrl = baseOrigin + href;
      const filename = urlToFile.get(fullUrl);
      if (filename) {
        $(el).attr("href", filename);
        count++;
      }
    }
  });

  return count;
}

/**
 * 画像戦略を適用
 */
async function applyImageStrategy(
  $: cheerio.CheerioAPI,
  strategy: ImageStrategy,
  baseUrl: string,
  screenshotDir: string,
  distDir: string
): Promise<number> {
  let count = 0;

  $("img").each((_, el) => {
    const $el = $(el);
    const src = $el.attr("src") || "";
    count++;

    switch (strategy) {
      case "original":
        // 元サイトの画像URLをそのまま使用（外部参照）
        // 既に絶対URLなら何もしない
        if (src && !src.startsWith("http") && !src.startsWith("data:")) {
          try {
            $el.attr("src", new URL(src, baseUrl).href);
          } catch { /* skip */ }
        }
        break;

      case "placeholder": {
        const width = parseInt($el.attr("width") || "300", 10);
        const height = parseInt($el.attr("height") || "200", 10);
        const alt = $el.attr("alt") || "";
        $el.attr(
          "src",
          `data:image/svg+xml,${encodeURIComponent(placeholderSvg(width, height, alt))}`
        );
        break;
      }

      case "screenshot":
        // スクショからの切り出しは完全自動化が困難なので、
        // 元画像URLを保持しつつ、取得不能時のフォールバックを設定
        if (src && !src.startsWith("data:")) {
          $el.attr(
            "onerror",
            `this.onerror=null;this.src='data:image/svg+xml,${encodeURIComponent(placeholderSvg(300, 200, "Image"))}'`
          );
        }
        break;
    }
  });

  // background-imageも処理
  if (strategy === "placeholder") {
    $("[style]").each((_, el) => {
      const $el = $(el);
      const style = $el.attr("style") || "";
      if (style.includes("background-image") || style.includes("background:")) {
        const replaced = style.replace(
          /url\(['"]?(https?:\/\/[^'")\s]+)['"]?\)/g,
          `url('data:image/svg+xml,${encodeURIComponent(placeholderSvg(400, 300))}')`
        );
        $el.attr("style", replaced);
      }
    });
  }

  return count;
}

/**
 * ナビゲーションの整合性確保
 * - 存在しないページへのリンクを除外しない（リンク切れは監査で検出済み）
 * - ただし、リンク先がdist内に存在するか確認して属性を付与
 */
function ensureNavConsistency(
  $: cheerio.CheerioAPI,
  wireframeFiles: string[],
  urlToFile: Map<string, string>
): void {
  const existingFiles = new Set(wireframeFiles.map((f) => path.basename(f)));

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";
    // 内部リンクで、ファイルが存在しない場合はdata属性でマーク
    if (
      href &&
      !href.startsWith("http") &&
      !href.startsWith("#") &&
      !href.startsWith("mailto:") &&
      !href.startsWith("tel:") &&
      !existingFiles.has(href)
    ) {
      $(el).attr("data-broken-link", "true");
    }
  });
}

/**
 * プレースホルダーSVG生成
 */
function placeholderSvg(width: number, height: number, text?: string): string {
  const label = text || `${width}x${height}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="%23e2e8f0"/>
    <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="14" fill="%2394a3b8">${label}</text>
  </svg>`;
}

/**
 * 404ページ生成
 */
function generate404Html(projectName: string): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>404 - Page Not Found</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0f172a; color: #e2e8f0; }
    .container { text-align: center; }
    h1 { font-size: 4rem; color: #38bdf8; margin: 0; }
    p { color: #94a3b8; margin: 16px 0; }
    a { color: #38bdf8; text-decoration: none; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="container">
    <h1>404</h1>
    <p>ページが見つかりませんでした</p>
    <a href="index.html">トップに戻る</a>
  </div>
</body>
</html>`;
}

/**
 * ライブサイトサーバー起動
 */
async function startLiveSite(
  distDir: string
): Promise<{ server: Server; port: number }> {
  // 既存のサーバーを停止
  closeLiveSite();

  const app = express();
  app.use(express.static(distDir));
  // SPAフォールバック（存在しないパスはindex.htmlを返す）
  app.use((req, res) => {
    res.sendFile(path.join(distDir, "404.html"), (err) => {
      if (err) res.status(404).send("Not Found");
    });
  });

  const port = CONFIG.preview.liveSitePort;

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      resolve({ server, port });
    });
    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        const server2 = app.listen(port + 1, () => {
          resolve({ server: server2, port: port + 1 });
        });
        server2.on("error", reject);
      } else {
        reject(err);
      }
    });
  });
}

// === ユーティリティ ===

function urlToFilename(url: string, baseUrl: string): string {
  try {
    const u = new URL(url);
    let pathname = u.pathname;
    if (pathname === "/" || pathname === "") return "index.html";
    pathname = pathname.replace(/^\//, "").replace(/\/$/, "");
    pathname = pathname.replace(/\//g, "-");
    if (!pathname.endsWith(".html")) pathname += ".html";
    return pathname;
  } catch {
    return "page-" + Buffer.from(url).toString("base64url").slice(0, 20) + ".html";
  }
}

async function listHtmlFiles(dir: string): Promise<string[]> {
  return listFiles(dir, ".html");
}

async function listFiles(dir: string, ext: string): Promise<string[]> {
  const files: string[] = [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() && entry.name.endsWith(ext)) {
        files.push(path.join(dir, entry.name));
      }
    }
  } catch { /* skip */ }
  return files;
}
