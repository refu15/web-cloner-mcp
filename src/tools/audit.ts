import path from "path";
import fs from "fs/promises";
import * as cheerio from "cheerio";
import { browserManager } from "../lib/browser";
import { previewServer } from "../lib/preview";
import { CONFIG } from "../config";
import type { SitemapResult } from "../lib/types";

export interface AuditCheckResult {
  id: string;
  name: string;
  category: string;
  status: "PASS" | "WARN" | "FAIL";
  detail: string;
  items?: string[];
}

export interface AuditResult {
  projectName: string;
  pageUrl: string;
  timestamp: string;
  results: AuditCheckResult[];
  score: number;
  summary: { pass: number; warn: number; fail: number };
}

export interface AuditAllResult {
  projectName: string;
  pages: AuditResult[];
  totalScore: number;
  previewUrl: string;
}

// ===== 10観点の監査チェッカー =====

type Checker = (ctx: CheckContext) => Promise<AuditCheckResult[]>;

interface CheckContext {
  /** 生成されたワイヤーフレームHTML */
  html: string;
  /** cheerioインスタンス */
  $: cheerio.CheerioAPI;
  /** 生成されたCSS */
  css: string;
  /** 元サイトURL */
  originalUrl: string;
  /** 元サイトHTML */
  originalHtml: string;
  /** 元サイトcheerio */
  $orig: cheerio.CheerioAPI;
  /** ワイヤーフレームファイルのパス */
  filePath: string;
  /** プロジェクト名 */
  projectName: string;
}

// --- 1. レイアウト再現度 ---
const checkLayout: Checker = async (ctx) => {
  const origTags = getTagStructure(ctx.$orig);
  const genTags = getTagStructure(ctx.$);

  const origSet = new Set(origTags);
  const genSet = new Set(genTags);
  const missing = origTags.filter((t) => !genSet.has(t));
  const extra = genTags.filter((t) => !origSet.has(t));

  const matchRate =
    origTags.length > 0
      ? Math.round(
          ((origTags.length - missing.length) / origTags.length) * 100
        )
      : 100;

  const status = matchRate >= 90 ? "PASS" : matchRate >= 70 ? "WARN" : "FAIL";

  return [
    {
      id: "LAYOUT-01",
      name: "レイアウト再現度",
      category: "レイアウト",
      status,
      detail: `セマンティック構造の一致率: ${matchRate}% (元: ${origTags.length}要素, 生成: ${genTags.length}要素, 欠落: ${missing.length})`,
      items: missing.length > 0 ? missing.slice(0, 10) : undefined,
    },
  ];
};

function getTagStructure($: cheerio.CheerioAPI): string[] {
  const tags: string[] = [];
  $("body *").each((_, el) => {
    const tag = (el as any).tagName;
    if (tag) tags.push(tag);
  });
  return tags;
}

// --- 2. レスポンシブ ---
const checkResponsive: Checker = async (ctx) => {
  const hasMediaQuery = /@media\s/.test(ctx.css);
  const hasViewportMeta = ctx.$('meta[name="viewport"]').length > 0;

  const results: AuditCheckResult[] = [];

  results.push({
    id: "RESP-01",
    name: "viewport meta",
    category: "レスポンシブ",
    status: hasViewportMeta ? "PASS" : "FAIL",
    detail: hasViewportMeta
      ? "viewport metaタグが設定されています"
      : "viewport metaタグがありません",
  });

  results.push({
    id: "RESP-02",
    name: "メディアクエリ",
    category: "レスポンシブ",
    status: hasMediaQuery ? "PASS" : "WARN",
    detail: hasMediaQuery
      ? "メディアクエリが含まれています"
      : "メディアクエリが見つかりません。レスポンシブ対応が不十分な可能性があります",
  });

  return results;
};

// --- 3. カラー/タイポグラフィ ---
const checkColorTypo: Checker = async (ctx) => {
  const origColors = extractColors(ctx.originalHtml);
  const genColors = extractColors(ctx.html);

  const origFonts = extractFontFamilies(ctx.originalHtml);
  const genFonts = extractFontFamilies(ctx.html);

  const colorMatch = setOverlap(origColors, genColors);
  const fontMatch = setOverlap(origFonts, genFonts);

  return [
    {
      id: "COLOR-01",
      name: "カラー一致率",
      category: "カラー/フォント",
      status: colorMatch >= 70 ? "PASS" : colorMatch >= 40 ? "WARN" : "FAIL",
      detail: `カラー一致率: ${colorMatch}% (元: ${origColors.size}色, 生成: ${genColors.size}色)`,
    },
    {
      id: "TYPO-01",
      name: "フォント一致率",
      category: "カラー/フォント",
      status: fontMatch >= 60 ? "PASS" : fontMatch >= 30 ? "WARN" : "FAIL",
      detail: `フォント一致率: ${fontMatch}% (元: ${origFonts.size}, 生成: ${genFonts.size})`,
    },
  ];
};

function extractColors(html: string): Set<string> {
  const colors = new Set<string>();
  const hexPattern = /#[0-9a-fA-F]{3,8}\b/g;
  const rgbPattern = /rgba?\([^)]+\)/g;
  let m;
  while ((m = hexPattern.exec(html))) colors.add(m[0].toLowerCase());
  while ((m = rgbPattern.exec(html))) colors.add(m[0].toLowerCase().replace(/\s/g, ""));
  return colors;
}

function extractFontFamilies(html: string): Set<string> {
  const fonts = new Set<string>();
  const pattern = /font-family\s*:\s*([^;}]+)/gi;
  let m;
  while ((m = pattern.exec(html))) {
    m[1].split(",").forEach((f) => {
      const name = f.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
      if (name && !["inherit", "initial", "unset"].includes(name)) {
        fonts.add(name);
      }
    });
  }
  return fonts;
}

function setOverlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 100;
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  for (const item of a) if (b.has(item)) overlap++;
  return Math.round((overlap / a.size) * 100);
}

// --- 4. ナビゲーション ---
const checkNavigation: Checker = async (ctx) => {
  const links: string[] = [];
  const broken: string[] = [];

  ctx.$("a[href]").each((_, el) => {
    const href = ctx.$(el).attr("href") || "";
    if (href && !href.startsWith("#") && !href.startsWith("javascript:") && !href.startsWith("mailto:") && !href.startsWith("tel:")) {
      links.push(href);
    }
  });

  // 内部リンクの整合性チェック（ワイヤーフレーム同士のリンク）
  // 外部URLへの接続チェックはスコープ外
  for (const link of links) {
    if (link.startsWith("/") || link.startsWith("./") || (!link.startsWith("http") && !link.startsWith("//"))) {
      // 相対リンク — ファイル存在チェック
      const dir = path.dirname(ctx.filePath);
      const target = path.resolve(dir, link.replace(/\.html$/, "") + ".html");
      try {
        await fs.access(target);
      } catch {
        // index.htmlもチェック
        const targetDir = path.resolve(dir, link, "index.html");
        try {
          await fs.access(targetDir);
        } catch {
          broken.push(link);
        }
      }
    }
  }

  return [
    {
      id: "NAV-01",
      name: "リンク数",
      category: "ナビゲーション",
      status: links.length > 0 ? "PASS" : "WARN",
      detail: `${links.length}個のリンクを検出`,
    },
    {
      id: "NAV-02",
      name: "内部リンク整合性",
      category: "ナビゲーション",
      status: broken.length === 0 ? "PASS" : "FAIL",
      detail:
        broken.length === 0
          ? "全内部リンクが有効です"
          : `${broken.length}個のリンク切れを検出`,
      items: broken.length > 0 ? broken.slice(0, 10) : undefined,
    },
  ];
};

// --- 5. 画像/アセット ---
const checkImages: Checker = async (ctx) => {
  const images: Array<{ src: string; alt: string }> = [];
  const missingAlt: string[] = [];

  ctx.$("img").each((_, el) => {
    const src = ctx.$(el).attr("src") || "";
    const alt = ctx.$(el).attr("alt");
    images.push({ src, alt: alt || "" });
    if (!alt && alt !== "") {
      missingAlt.push(src);
    }
  });

  const emptySrc = images.filter((i) => !i.src || i.src === "");

  return [
    {
      id: "IMG-01",
      name: "画像数",
      category: "画像/アセット",
      status: "PASS",
      detail: `${images.length}個の画像を検出`,
    },
    {
      id: "IMG-02",
      name: "alt属性",
      category: "画像/アセット",
      status: missingAlt.length === 0 ? "PASS" : "WARN",
      detail:
        missingAlt.length === 0
          ? "全画像にalt属性があります"
          : `${missingAlt.length}個の画像にalt属性がありません`,
      items: missingAlt.length > 0 ? missingAlt.slice(0, 5) : undefined,
    },
    {
      id: "IMG-03",
      name: "空src",
      category: "画像/アセット",
      status: emptySrc.length === 0 ? "PASS" : "FAIL",
      detail:
        emptySrc.length === 0
          ? "全画像にsrcが設定されています"
          : `${emptySrc.length}個の画像にsrcがありません`,
    },
  ];
};

// --- 6. SEO ---
const checkSeo: Checker = async (ctx) => {
  const results: AuditCheckResult[] = [];

  const title = ctx.$("title").text().trim();
  results.push({
    id: "SEO-01",
    name: "titleタグ",
    category: "SEO",
    status: title ? "PASS" : "FAIL",
    detail: title ? `title: "${title}"` : "titleタグがありません",
  });

  const desc = ctx.$('meta[name="description"]').attr("content") || "";
  results.push({
    id: "SEO-02",
    name: "meta description",
    category: "SEO",
    status: desc ? "PASS" : "WARN",
    detail: desc ? `description設定済み (${desc.length}文字)` : "meta descriptionがありません",
  });

  const ogTitle = ctx.$('meta[property="og:title"]').attr("content");
  const ogDesc = ctx.$('meta[property="og:description"]').attr("content");
  const ogImage = ctx.$('meta[property="og:image"]').attr("content");
  const ogCount = [ogTitle, ogDesc, ogImage].filter(Boolean).length;
  results.push({
    id: "SEO-03",
    name: "OGP",
    category: "SEO",
    status: ogCount >= 3 ? "PASS" : ogCount >= 1 ? "WARN" : "WARN",
    detail: `OGPタグ: ${ogCount}/3 (title: ${ogTitle ? "有" : "無"}, desc: ${ogDesc ? "有" : "無"}, image: ${ogImage ? "有" : "無"})`,
  });

  // 見出し階層チェック
  const headings: string[] = [];
  ctx.$("h1, h2, h3, h4, h5, h6").each((_, el) => {
    headings.push((el as any).tagName);
  });
  const h1Count = headings.filter((h) => h === "h1").length;
  results.push({
    id: "SEO-04",
    name: "見出し階層",
    category: "SEO",
    status: h1Count === 1 ? "PASS" : h1Count === 0 ? "WARN" : "WARN",
    detail: `h1: ${h1Count}個, 見出し合計: ${headings.length}個`,
  });

  return results;
};

// --- 7. パフォーマンス ---
const checkPerformance: Checker = async (ctx) => {
  const results: AuditCheckResult[] = [];

  // HTML サイズ
  const htmlSize = Buffer.byteLength(ctx.html, "utf-8");
  results.push({
    id: "PERF-01",
    name: "HTMLサイズ",
    category: "パフォーマンス",
    status: htmlSize < 500_000 ? "PASS" : htmlSize < 1_000_000 ? "WARN" : "FAIL",
    detail: `${(htmlSize / 1024).toFixed(1)} KB`,
  });

  // CSS サイズ
  const cssSize = Buffer.byteLength(ctx.css, "utf-8");
  results.push({
    id: "PERF-02",
    name: "CSSサイズ",
    category: "パフォーマンス",
    status: cssSize < 300_000 ? "PASS" : cssSize < 800_000 ? "WARN" : "FAIL",
    detail: `${(cssSize / 1024).toFixed(1)} KB`,
  });

  // インラインstyle の数
  const inlineStyles = ctx.$("[style]").length;
  results.push({
    id: "PERF-03",
    name: "インラインスタイル",
    category: "パフォーマンス",
    status: inlineStyles < 20 ? "PASS" : inlineStyles < 50 ? "WARN" : "FAIL",
    detail: `${inlineStyles}個のインラインstyle属性`,
  });

  return results;
};

// --- 8. アクセシビリティ ---
const checkAccessibility: Checker = async (ctx) => {
  const results: AuditCheckResult[] = [];

  // lang属性
  const lang = ctx.$("html").attr("lang");
  results.push({
    id: "A11Y-01",
    name: "lang属性",
    category: "アクセシビリティ",
    status: lang ? "PASS" : "WARN",
    detail: lang ? `lang="${lang}"` : "html要素にlang属性がありません",
  });

  // alt属性（IMG-02と重複するが、アクセシビリティ観点として別カウント）
  let totalImg = 0;
  let missingAlt = 0;
  ctx.$("img").each((_, el) => {
    totalImg++;
    if (!ctx.$(el).attr("alt") && ctx.$(el).attr("alt") !== "") missingAlt++;
  });
  results.push({
    id: "A11Y-02",
    name: "画像alt属性",
    category: "アクセシビリティ",
    status: missingAlt === 0 ? "PASS" : "WARN",
    detail: `${totalImg}画像中${missingAlt}個にalt属性がありません`,
  });

  // フォーム label
  const inputs = ctx.$("input:not([type=hidden]):not([type=submit]):not([type=button])").length;
  const labels = ctx.$("label").length;
  results.push({
    id: "A11Y-03",
    name: "フォームlabel",
    category: "アクセシビリティ",
    status: inputs === 0 || labels >= inputs ? "PASS" : "WARN",
    detail: `input: ${inputs}個, label: ${labels}個`,
  });

  // aria-* の使用状況
  const ariaCount = ctx.$("[aria-label], [aria-labelledby], [aria-describedby], [role]").length;
  results.push({
    id: "A11Y-04",
    name: "ARIA属性",
    category: "アクセシビリティ",
    status: ariaCount > 0 ? "PASS" : "WARN",
    detail: `${ariaCount}個のARIA属性を検出`,
  });

  return results;
};

// --- 9. コード品質 ---
const checkCodeQuality: Checker = async (ctx) => {
  const results: AuditCheckResult[] = [];

  // セマンティックタグの使用
  const semanticTags = ["header", "nav", "main", "article", "section", "aside", "footer"];
  const found = semanticTags.filter((tag) => ctx.$(tag).length > 0);
  results.push({
    id: "CODE-01",
    name: "セマンティックHTML",
    category: "コード品質",
    status: found.length >= 3 ? "PASS" : found.length >= 1 ? "WARN" : "FAIL",
    detail: `セマンティックタグ: ${found.join(", ") || "なし"} (${found.length}/${semanticTags.length})`,
  });

  // DOCTYPE
  const hasDoctype = ctx.html.trim().toLowerCase().startsWith("<!doctype");
  results.push({
    id: "CODE-02",
    name: "DOCTYPE宣言",
    category: "コード品質",
    status: hasDoctype ? "PASS" : "FAIL",
    detail: hasDoctype ? "DOCTYPE宣言あり" : "DOCTYPE宣言がありません",
  });

  // charset
  const hasCharset =
    ctx.$('meta[charset]').length > 0 ||
    ctx.$('meta[http-equiv="Content-Type"]').length > 0;
  results.push({
    id: "CODE-03",
    name: "文字コード宣言",
    category: "コード品質",
    status: hasCharset ? "PASS" : "FAIL",
    detail: hasCharset ? "文字コード宣言あり" : "文字コード宣言がありません",
  });

  // script残存チェック（パーサーで除去済みのはず）
  const scripts = ctx.$("script").length;
  results.push({
    id: "CODE-04",
    name: "scriptタグ除去",
    category: "コード品質",
    status: scripts === 0 ? "PASS" : "WARN",
    detail: scripts === 0 ? "scriptタグなし（クリーン）" : `${scripts}個のscriptタグが残存`,
  });

  return results;
};

// --- 10. セキュリティ（基本チェック） ---
const checkSecurityBasic: Checker = async (ctx) => {
  const results: AuditCheckResult[] = [];

  // Mixed content
  const httpRefs: string[] = [];
  ctx.$("[src], [href]").each((_, el) => {
    const src = ctx.$(el).attr("src") || ctx.$(el).attr("href") || "";
    if (src.startsWith("http://") && !src.startsWith("http://localhost")) {
      httpRefs.push(src);
    }
  });
  results.push({
    id: "SEC-01",
    name: "Mixed Content",
    category: "セキュリティ",
    status: httpRefs.length === 0 ? "PASS" : "WARN",
    detail:
      httpRefs.length === 0
        ? "HTTPリソース参照なし"
        : `${httpRefs.length}個のHTTPリソース参照を検出`,
    items: httpRefs.length > 0 ? httpRefs.slice(0, 5) : undefined,
  });

  // inline event handlers（XSSリスク）
  const eventAttrs = ["onclick", "onerror", "onload", "onmouseover", "onfocus"];
  const inlineEvents: string[] = [];
  for (const attr of eventAttrs) {
    ctx.$(`[${attr}]`).each((_, el) => {
      inlineEvents.push(`${(el as any).tagName}[${attr}]`);
    });
  }
  results.push({
    id: "SEC-02",
    name: "インラインイベントハンドラ",
    category: "セキュリティ",
    status: inlineEvents.length === 0 ? "PASS" : "FAIL",
    detail:
      inlineEvents.length === 0
        ? "インラインイベントハンドラなし（安全）"
        : `${inlineEvents.length}個のインラインイベントハンドラを検出（XSSリスク）`,
    items: inlineEvents.length > 0 ? inlineEvents.slice(0, 5) : undefined,
  });

  // javascript: URLs
  const jsUrls: string[] = [];
  ctx.$("a[href]").each((_, el) => {
    const href = ctx.$(el).attr("href") || "";
    if (href.startsWith("javascript:")) jsUrls.push(href);
  });
  results.push({
    id: "SEC-03",
    name: "javascript: URL",
    category: "セキュリティ",
    status: jsUrls.length === 0 ? "PASS" : "FAIL",
    detail:
      jsUrls.length === 0
        ? "javascript: URLなし（安全）"
        : `${jsUrls.length}個のjavascript: URLを検出`,
    items: jsUrls.length > 0 ? jsUrls.slice(0, 5) : undefined,
  });

  // 外部リソースの数
  const externalRefs: string[] = [];
  ctx.$("[src], link[href]").each((_, el) => {
    const url = ctx.$(el).attr("src") || ctx.$(el).attr("href") || "";
    if (url.startsWith("http://") || url.startsWith("https://")) {
      try {
        const host = new URL(url).hostname;
        externalRefs.push(host);
      } catch { /* skip */ }
    }
  });
  const uniqueHosts = new Set(externalRefs);
  results.push({
    id: "SEC-04",
    name: "外部リソース依存",
    category: "セキュリティ",
    status: uniqueHosts.size <= 5 ? "PASS" : uniqueHosts.size <= 10 ? "WARN" : "FAIL",
    detail: `${uniqueHosts.size}個の外部ドメインに依存: ${Array.from(uniqueHosts).slice(0, 5).join(", ")}`,
  });

  return results;
};

// ===== チェッカー一覧 =====
const ALL_CHECKERS: Checker[] = [
  checkLayout,
  checkResponsive,
  checkColorTypo,
  checkNavigation,
  checkImages,
  checkSeo,
  checkPerformance,
  checkAccessibility,
  checkCodeQuality,
  checkSecurityBasic,
];

// ===== メインエクスポート =====

export async function auditSite(params: {
  projectName: string;
  pageUrl?: string;
}): Promise<AuditAllResult> {
  const { projectName, pageUrl } = params;
  const projectDir = path.join(CONFIG.outputDir, projectName);
  const wireframeDir = path.join(projectDir, "wireframes");
  const auditDir = path.join(projectDir, "audit-reports");
  await fs.mkdir(auditDir, { recursive: true });

  // サイトマップ読み込み
  const sitemapPath = path.join(projectDir, "sitemap.json");
  const sitemapData = JSON.parse(
    await fs.readFile(sitemapPath, "utf-8")
  ) as SitemapResult;

  const targetPages = pageUrl
    ? sitemapData.pages.filter((p) => p.url === pageUrl)
    : sitemapData.pages;

  if (targetPages.length === 0) {
    throw new Error("対象ページがありません");
  }

  const allPageResults: AuditResult[] = [];

  for (const page of targetPages) {
    const filename = urlToFilename(page.url, sitemapData.baseUrl);
    const filePath = path.join(wireframeDir, filename);

    let html: string;
    try {
      html = await fs.readFile(filePath, "utf-8");
    } catch {
      continue; // ワイヤーフレームがないページはスキップ
    }

    const $ = cheerio.load(html);
    const css = extractInlineCss(html);

    // 元サイトHTML取得
    let originalHtml: string;
    try {
      const orig = await browserManager.getPageContent(page.url);
      originalHtml = orig.html;
    } catch {
      originalHtml = "";
    }
    const $orig = cheerio.load(originalHtml);

    const ctx: CheckContext = {
      html,
      $,
      css,
      originalUrl: page.url,
      originalHtml,
      $orig,
      filePath,
      projectName,
    };

    // 全チェッカー実行
    const results: AuditCheckResult[] = [];
    for (const checker of ALL_CHECKERS) {
      const checkResults = await checker(ctx);
      results.push(...checkResults);
    }

    const pass = results.filter((r) => r.status === "PASS").length;
    const warn = results.filter((r) => r.status === "WARN").length;
    const fail = results.filter((r) => r.status === "FAIL").length;
    const total = results.length || 1;
    const score = Math.round((pass / total) * 100);

    const auditResult: AuditResult = {
      projectName,
      pageUrl: page.url,
      timestamp: new Date().toISOString(),
      results,
      score,
      summary: { pass, warn, fail },
    };

    allPageResults.push(auditResult);

    // ページ別レポート保存
    await fs.writeFile(
      path.join(auditDir, filename.replace(".html", "-audit.json")),
      JSON.stringify(auditResult, null, 2),
      "utf-8"
    );
  }

  // 全体スコア
  const totalScore =
    allPageResults.length > 0
      ? Math.round(
          allPageResults.reduce((sum, r) => sum + r.score, 0) /
            allPageResults.length
        )
      : 0;

  // 全結果を1つにまとめてレポート表示用データを作成
  const allResults = allPageResults.flatMap((p) => p.results);

  // プレビュー起動
  const previewUrl = await previewServer.startPreview(
    "audit-report",
    {
      projectName,
      results: allResults,
      pages: allPageResults,
      totalScore,
    },
    auditDir
  );

  return {
    projectName,
    pages: allPageResults,
    totalScore,
    previewUrl,
  };
}

function extractInlineCss(html: string): string {
  const $ = cheerio.load(html);
  const styles: string[] = [];
  $("style").each((_, el) => {
    styles.push($(el).text());
  });
  return styles.join("\n");
}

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
