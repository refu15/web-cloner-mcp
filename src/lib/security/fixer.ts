import path from "path";
import fs from "fs/promises";
import * as cheerio from "cheerio";
import type { AttackResult } from "./attacker";

export interface FixResult {
  id: string;
  fixed: boolean;
  description: string;
  filesModified: string[];
}

/**
 * FAIL/WARN 項目を自動修正する
 */
export async function autoFix(
  results: AttackResult[],
  distDir: string,
  projectName: string
): Promise<FixResult[]> {
  const fixes: FixResult[] = [];
  const failResults = results.filter(
    (r) => r.status === "FAIL" || r.status === "WARN"
  );

  for (const result of failResults) {
    const fix = await applyFix(result, distDir, projectName);
    if (fix) fixes.push(fix);
  }

  return fixes;
}

async function applyFix(
  result: AttackResult,
  distDir: string,
  projectName: string
): Promise<FixResult | null> {
  switch (result.id) {
    case "A-01":
      return fixInlineEventHandlers(distDir);
    case "A-09":
      return fixJavascriptUrls(distDir);
    case "C-08":
      return fixMixedContent(distDir);
    case "C-11":
      return fixSourceMapReferences(distDir);
    case "E-08":
      return fixHtmlComments(distDir);
    case "E-10":
      return fixGeneratorMeta(distDir);
    case "B-04":
      return fixSourceMapFiles(distDir);
    default:
      // セキュリティヘッダー系 (C-01〜C-07)
      if (result.id.startsWith("C-0") && result.status !== "PASS") {
        return fixSecurityHeaders(distDir, projectName);
      }
      return null;
  }
}

/** インラインイベントハンドラの除去 */
async function fixInlineEventHandlers(distDir: string): Promise<FixResult> {
  const modified: string[] = [];
  const eventAttrs = [
    "onclick", "onerror", "onload", "onmouseover", "onfocus",
    "onblur", "onsubmit", "onchange", "onkeyup", "onkeydown",
    "onmouseout", "ondblclick", "oncontextmenu",
  ];

  const files = await getHtmlFiles(distDir);
  for (const file of files) {
    const html = await fs.readFile(file, "utf-8");
    const $ = cheerio.load(html);
    let changed = false;

    $("*").each((_, el) => {
      for (const attr of eventAttrs) {
        if ($(el).attr(attr)) {
          $(el).removeAttr(attr);
          changed = true;
        }
      }
    });

    if (changed) {
      await fs.writeFile(file, $.html(), "utf-8");
      modified.push(path.relative(distDir, file));
    }
  }

  return {
    id: "A-01",
    fixed: modified.length > 0,
    description: `${modified.length}ファイルからインラインイベントハンドラを除去`,
    filesModified: modified,
  };
}

/** javascript: URLの除去 */
async function fixJavascriptUrls(distDir: string): Promise<FixResult> {
  const modified: string[] = [];
  const files = await getHtmlFiles(distDir);

  for (const file of files) {
    const html = await fs.readFile(file, "utf-8");
    const $ = cheerio.load(html);
    let changed = false;

    $('a[href^="javascript:"]').each((_, el) => {
      $(el).attr("href", "#");
      changed = true;
    });

    if (changed) {
      await fs.writeFile(file, $.html(), "utf-8");
      modified.push(path.relative(distDir, file));
    }
  }

  return {
    id: "A-09",
    fixed: modified.length > 0,
    description: `${modified.length}ファイルのjavascript: URLを#に置換`,
    filesModified: modified,
  };
}

/** Mixed Contentの修正（http:// → https:// or 相対パス） */
async function fixMixedContent(distDir: string): Promise<FixResult> {
  const modified: string[] = [];
  const files = await getHtmlFiles(distDir);

  for (const file of files) {
    let html = await fs.readFile(file, "utf-8");
    const original = html;

    // http:// → https:// に一括変換（localhost除く）
    html = html.replace(
      /http:\/\/(?!localhost)/g,
      "https://"
    );

    if (html !== original) {
      await fs.writeFile(file, html, "utf-8");
      modified.push(path.relative(distDir, file));
    }
  }

  return {
    id: "C-08",
    fixed: modified.length > 0,
    description: `${modified.length}ファイルのHTTPリンクをHTTPSに変換`,
    filesModified: modified,
  };
}

/** ソースマップ参照コメントの除去 */
async function fixSourceMapReferences(distDir: string): Promise<FixResult> {
  const modified: string[] = [];
  const files = await getAllFiles(distDir);

  for (const file of files) {
    if (!file.endsWith(".js") && !file.endsWith(".css")) continue;
    let content = await fs.readFile(file, "utf-8");
    const original = content;

    content = content.replace(/\/\/[#@]\s*sourceMappingURL=.*$/gm, "");
    content = content.replace(/\/\*[#@]\s*sourceMappingURL=.*?\*\//g, "");

    if (content !== original) {
      await fs.writeFile(file, content, "utf-8");
      modified.push(path.relative(distDir, file));
    }
  }

  return {
    id: "C-11",
    fixed: modified.length > 0,
    description: `${modified.length}ファイルからsourceMappingURL参照を除去`,
    filesModified: modified,
  };
}

/** HTMLコメント内の危険な情報を除去 */
async function fixHtmlComments(distDir: string): Promise<FixResult> {
  const modified: string[] = [];
  const dangerousKeywords =
    /(?:password|secret|key|token|credential|TODO|FIXME|HACK|api[_-]?key)/i;

  const files = await getHtmlFiles(distDir);
  for (const file of files) {
    let html = await fs.readFile(file, "utf-8");
    const original = html;

    html = html.replace(/<!--([\s\S]*?)-->/g, (match, content) => {
      if (dangerousKeywords.test(content)) return "";
      return match;
    });

    if (html !== original) {
      await fs.writeFile(file, html, "utf-8");
      modified.push(path.relative(distDir, file));
    }
  }

  return {
    id: "E-08",
    fixed: modified.length > 0,
    description: `${modified.length}ファイルから危険なHTMLコメントを除去`,
    filesModified: modified,
  };
}

/** generator metaタグの除去 */
async function fixGeneratorMeta(distDir: string): Promise<FixResult> {
  const modified: string[] = [];
  const files = await getHtmlFiles(distDir);

  for (const file of files) {
    const html = await fs.readFile(file, "utf-8");
    const $ = cheerio.load(html);
    let changed = false;

    $('meta[name="generator"]').each((_, el) => {
      $(el).remove();
      changed = true;
    });

    if (changed) {
      await fs.writeFile(file, $.html(), "utf-8");
      modified.push(path.relative(distDir, file));
    }
  }

  return {
    id: "E-10",
    fixed: modified.length > 0,
    description: `${modified.length}ファイルからgenerator metaタグを除去`,
    filesModified: modified,
  };
}

/** .mapファイルの削除 */
async function fixSourceMapFiles(distDir: string): Promise<FixResult> {
  const deleted: string[] = [];
  const files = await getAllFiles(distDir);

  for (const file of files) {
    if (file.endsWith(".map")) {
      await fs.unlink(file);
      deleted.push(path.relative(distDir, file));
    }
  }

  return {
    id: "B-04",
    fixed: deleted.length > 0,
    description: `${deleted.length}個のソースマップファイルを削除`,
    filesModified: deleted,
  };
}

/** vercel.jsonにセキュリティヘッダーを追加 */
async function fixSecurityHeaders(
  distDir: string,
  projectName: string
): Promise<FixResult> {
  const vercelJsonPath = path.join(distDir, "vercel.json");
  let config: any = {};

  try {
    const existing = await fs.readFile(vercelJsonPath, "utf-8");
    config = JSON.parse(existing);
  } catch {
    // ファイルなし — 新規作成
  }

  if (!config.headers) config.headers = [];

  // 既存のセキュリティヘッダー設定があるかチェック
  const existingHeaders = new Set(
    config.headers
      .flatMap((h: any) => (h.headers || []).map((hh: any) => hh.key?.toLowerCase()))
  );

  const securityHeaders = [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    {
      key: "Content-Security-Policy",
      value: "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com;",
    },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=()",
    },
    {
      key: "Strict-Transport-Security",
      value: "max-age=31536000; includeSubDomains",
    },
  ];

  const newHeaders = securityHeaders.filter(
    (h) => !existingHeaders.has(h.key.toLowerCase())
  );

  if (newHeaders.length > 0) {
    config.headers.push({
      source: "/(.*)",
      headers: newHeaders,
    });
  }

  await fs.writeFile(
    vercelJsonPath,
    JSON.stringify(config, null, 2),
    "utf-8"
  );

  return {
    id: "C-HEADERS",
    fixed: newHeaders.length > 0,
    description: `vercel.jsonに${newHeaders.length}個のセキュリティヘッダーを追加`,
    filesModified: ["vercel.json"],
  };
}

// === ヘルパー ===

async function getHtmlFiles(dir: string): Promise<string[]> {
  const all = await getAllFiles(dir);
  return all.filter((f) => f.endsWith(".html") || f.endsWith(".htm"));
}

async function getAllFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await getAllFiles(full)));
      } else {
        files.push(full);
      }
    }
  } catch { /* skip */ }
  return files;
}
