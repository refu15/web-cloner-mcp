import path from "path";
import fs from "fs/promises";
import { browserManager } from "../lib/browser";
import { parseAndCleanHtml, type ParsedPage } from "../lib/parser";
import { previewServer } from "../lib/preview";
import { CONFIG } from "../config";
import type { SitemapResult } from "../lib/types";

export interface WireframeResult {
  projectName: string;
  pages: Array<{
    url: string;
    title: string;
    outputFile: string;
    imageCount: number;
    fontCount: number;
  }>;
  totalPages: number;
  previewUrl: string;
}

/**
 * サイトマップの各ページからHTML/CSSワイヤーフレームを生成する
 */
export async function generateWireframe(params: {
  projectName: string;
  pageUrl?: string;
}): Promise<WireframeResult> {
  const { projectName, pageUrl } = params;
  const projectDir = path.join(CONFIG.outputDir, projectName);
  const wireframeDir = path.join(projectDir, "wireframes");
  await fs.mkdir(wireframeDir, { recursive: true });

  // サイトマップ読み込み
  const sitemapPath = path.join(projectDir, "sitemap.json");
  const sitemapData = JSON.parse(
    await fs.readFile(sitemapPath, "utf-8")
  ) as SitemapResult;

  // 対象ページの決定
  const targetPages = pageUrl
    ? sitemapData.pages.filter((p) => p.url === pageUrl)
    : sitemapData.pages;

  if (targetPages.length === 0) {
    throw new Error(
      pageUrl
        ? `ページが見つかりません: ${pageUrl}`
        : "サイトマップにページがありません。先に crawl_sitemap を実行してください。"
    );
  }

  const results: WireframeResult["pages"] = [];

  for (const targetPage of targetPages) {
    const parsed = await processPage(targetPage.url, sitemapData.baseUrl);
    const filename = urlToFilename(targetPage.url, sitemapData.baseUrl);
    const outputFile = path.join(wireframeDir, filename);

    await fs.writeFile(outputFile, parsed.cleanHtml, "utf-8");

    // CSS単体も保存（デバッグ用）
    const cssFile = outputFile.replace(".html", ".css");
    await fs.writeFile(cssFile, parsed.cleanCss, "utf-8");

    // アセット情報も保存
    const metaFile = outputFile.replace(".html", ".meta.json");
    await fs.writeFile(
      metaFile,
      JSON.stringify(
        {
          url: targetPage.url,
          title: parsed.meta.title,
          assets: parsed.assets,
        },
        null,
        2
      ),
      "utf-8"
    );

    results.push({
      url: targetPage.url,
      title: parsed.meta.title,
      outputFile: filename,
      imageCount: parsed.assets.images.length,
      fontCount: parsed.assets.fonts.length,
    });
  }

  // ギャラリーHTML生成（ページ一覧 + 遷移リンク）— トップページindex.htmlとは別ファイル
  const galleryHtml = generateIndexHtml(projectName, results, sitemapData.baseUrl);
  await fs.writeFile(path.join(wireframeDir, "_gallery.html"), galleryHtml, "utf-8");

  // プレビュー起動（最初のページの比較ビュー）
  const firstPage = targetPages[0];
  const firstFilename = urlToFilename(firstPage.url, sitemapData.baseUrl);
  const previewUrl = await previewServer.startPreview(
    "comparison",
    {
      projectName,
      originalUrl: firstPage.url,
      wireframePath: `/wireframes/${firstFilename}`,
      pages: results,
      baseUrl: sitemapData.baseUrl,
    },
    wireframeDir
  );

  return {
    projectName,
    pages: results,
    totalPages: results.length,
    previewUrl,
  };
}

/**
 * 1ページ分のHTML/CSS取得・クリーニング
 */
async function processPage(
  url: string,
  baseUrl: string
): Promise<ParsedPage> {
  const { html, css } = await browserManager.getPageContent(url);
  return parseAndCleanHtml(html, baseUrl, css);
}

/**
 * URLからファイル名を生成
 */
function urlToFilename(url: string, baseUrl: string): string {
  try {
    const u = new URL(url);
    const base = new URL(baseUrl);
    let pathname = u.pathname;

    // トップページ
    if (pathname === "/" || pathname === "") {
      return "index.html";
    }

    // 末尾のスラッシュを除去してファイル名に変換
    pathname = pathname.replace(/^\//, "").replace(/\/$/, "");
    // スラッシュをハイフンに
    pathname = pathname.replace(/\//g, "-");
    // 拡張子がなければ.htmlを追加
    if (!pathname.endsWith(".html")) {
      pathname += ".html";
    }

    return pathname;
  } catch {
    return "page-" + Buffer.from(url).toString("base64url").slice(0, 20) + ".html";
  }
}

/**
 * ワイヤーフレーム一覧のインデックスHTML
 */
function generateIndexHtml(
  projectName: string,
  pages: WireframeResult["pages"],
  baseUrl: string
): string {
  const rows = pages
    .map(
      (p) =>
        `<tr>
          <td><a href="${p.outputFile}">${p.title || p.url}</a></td>
          <td><a href="${p.url}" target="_blank">${p.url}</a></td>
          <td>${p.imageCount}</td>
          <td>${p.fontCount}</td>
        </tr>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ワイヤーフレーム一覧 - ${projectName}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #e2e8f0; padding: 24px; }
    h1 { font-size: 1.5rem; color: #38bdf8; margin-bottom: 8px; }
    .meta { color: #94a3b8; margin-bottom: 24px; font-size: 0.875rem; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 10px 14px; text-align: left; border-bottom: 1px solid #334155; }
    th { color: #94a3b8; font-size: 0.75rem; text-transform: uppercase; }
    a { color: #38bdf8; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .nav { margin-top: 24px; display: flex; gap: 12px; }
    .nav a { background: #1e293b; padding: 8px 16px; border-radius: 6px; font-size: 0.875rem; }
    .nav a:hover { background: #334155; }
  </style>
</head>
<body>
  <h1>ワイヤーフレーム一覧: ${projectName}</h1>
  <div class="meta">元サイト: <a href="${baseUrl}" target="_blank">${baseUrl}</a> | ${pages.length}ページ</div>
  <table>
    <thead>
      <tr><th>ページ</th><th>元URL</th><th>画像数</th><th>フォント数</th></tr>
    </thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
  <div class="nav">
    ${pages.map((p) => `<a href="${p.outputFile}">${p.title || p.outputFile}</a>`).join("\n    ")}
  </div>
</body>
</html>`;
}
