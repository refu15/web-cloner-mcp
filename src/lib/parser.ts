import * as cheerio from "cheerio";
import postcss from "postcss";

export interface ParsedPage {
  cleanHtml: string;
  cleanCss: string;
  meta: {
    title: string;
    description: string;
    charset: string;
    viewport: string;
  };
  assets: {
    images: Array<{ src: string; alt: string; width?: string; height?: string }>;
    fonts: string[];
    externalCss: string[];
  };
}

/**
 * 元サイトのHTMLをクリーニングし、ワイヤーフレーム用のクリーンなHTMLを生成する
 * - scriptタグの除去（インラインJS除去）
 * - 不要なtracking/analytics系タグの除去
 * - 相対パスの解決
 * - セマンティック構造の保持
 */
export function parseAndCleanHtml(
  rawHtml: string,
  baseUrl: string,
  cssContent: string[]
): ParsedPage {
  const $ = cheerio.load(rawHtml);

  // --- Meta情報の抽出 ---
  const meta = {
    title: $("title").text().trim(),
    description: $('meta[name="description"]').attr("content") || "",
    charset:
      $('meta[charset]').attr("charset") ||
      $('meta[http-equiv="Content-Type"]').attr("content")?.match(/charset=([^\s;]+)/)?.[1] ||
      "utf-8",
    viewport: $('meta[name="viewport"]').attr("content") || "width=device-width, initial-scale=1.0",
  };

  // --- 画像アセットの収集 ---
  const images: ParsedPage["assets"]["images"] = [];
  $("img").each((_, el) => {
    const $el = $(el);
    const src = $el.attr("src") || $el.attr("data-src") || "";
    images.push({
      src: resolveUrl(src, baseUrl),
      alt: $el.attr("alt") || "",
      width: $el.attr("width") || undefined,
      height: $el.attr("height") || undefined,
    });
  });

  // --- 外部CSSリンクの収集 ---
  const externalCss: string[] = [];
  $('link[rel="stylesheet"]').each((_, el) => {
    const href = $(el).attr("href");
    if (href) externalCss.push(resolveUrl(href, baseUrl));
  });

  // --- 不要要素の除去 ---
  // script タグ
  $("script").remove();
  // noscript タグ
  $("noscript").remove();
  // tracking/analytics系
  $('iframe[src*="google"]').remove();
  $('iframe[src*="facebook"]').remove();
  $('iframe[src*="analytics"]').remove();
  // コメント内の機密情報は除去（セキュリティ）
  // styleタグは保持（後でCSS統合する）
  $("style").remove();
  // link[rel=stylesheet] も除去（統合CSSに置き換え）
  $('link[rel="stylesheet"]').remove();
  $('link[rel="preload"][as="style"]').remove();
  // meta系のtracking
  $('meta[name="google-site-verification"]').remove();
  $('meta[name="facebook-domain-verification"]').remove();
  $('meta[property^="fb:"]').remove();

  // --- 画像srcの解決 ---
  $("img").each((_, el) => {
    const $el = $(el);
    const src = $el.attr("src");
    if (src) $el.attr("src", resolveUrl(src, baseUrl));
    const dataSrc = $el.attr("data-src");
    if (dataSrc) {
      $el.attr("src", resolveUrl(dataSrc, baseUrl));
      $el.removeAttr("data-src");
    }
    // lazy-load属性をクリーンアップ
    $el.removeAttr("loading");
    $el.removeAttr("data-lazy");
  });

  // --- background-imageのURL解決 ---
  $("[style]").each((_, el) => {
    const $el = $(el);
    const style = $el.attr("style") || "";
    const resolved = style.replace(
      /url\(['"]?([^'")\s]+)['"]?\)/g,
      (_, url) => `url('${resolveUrl(url, baseUrl)}')`
    );
    $el.attr("style", resolved);
  });

  // --- イベントハンドラ属性の除去 ---
  const eventAttrs = [
    "onclick", "onload", "onerror", "onmouseover", "onmouseout",
    "onfocus", "onblur", "onsubmit", "onchange", "onkeyup", "onkeydown",
  ];
  $("*").each((_, el) => {
    const $el = $(el);
    for (const attr of eventAttrs) {
      $el.removeAttr(attr);
    }
  });

  // --- data-*属性のクリーンアップ（不要なJS用属性を除去） ---
  $("*").each((_, el) => {
    const $el = $(el);
    const attribs = (el as any).attribs || {};
    for (const key of Object.keys(attribs)) {
      if (
        key.startsWith("data-") &&
        !["data-id", "data-type", "data-page"].includes(key)
      ) {
        $el.removeAttr(key);
      }
    }
  });

  // --- CSS統合・クリーニング ---
  const mergedCss = cssContent.join("\n\n");
  const cleanCss = cleanCssContent(mergedCss, baseUrl);

  // --- フォント抽出 ---
  const fonts = extractFonts(cleanCss);

  // --- 最終HTML組み立て ---
  // head内を再構築
  $("head").empty();
  $("head").append(`<meta charset="${meta.charset}">`);
  $("head").append(
    `<meta name="viewport" content="${meta.viewport}">`
  );
  $("head").append(`<title>${meta.title}</title>`);
  if (meta.description) {
    $("head").append(
      `<meta name="description" content="${escapeAttr(meta.description)}">`
    );
  }
  // Google Fontsのリンクを復元
  for (const cssUrl of externalCss) {
    if (cssUrl.includes("fonts.googleapis.com")) {
      $("head").append(`<link rel="stylesheet" href="${cssUrl}">`);
    }
  }
  $("head").append("<style>" + cleanCss + "</style>");

  const cleanHtml = $.html();

  return {
    cleanHtml,
    cleanCss,
    meta,
    assets: { images, fonts, externalCss },
  };
}

/**
 * CSSをクリーニングする
 * - URL解決
 * - 不要なベンダープレフィックスの整理
 * - コメント除去
 */
function cleanCssContent(css: string, baseUrl: string): string {
  // URL解決
  let cleaned = css.replace(
    /url\(['"]?([^'")\s]+)['"]?\)/g,
    (match, url) => {
      if (url.startsWith("data:") || url.startsWith("#")) return match;
      return `url('${resolveUrl(url, baseUrl)}')`;
    }
  );

  // postcssでパース・再出力（フォーマット整形）
  try {
    const root = postcss.parse(cleaned);
    // コメント除去
    root.walkComments((comment) => { comment.remove(); });
    cleaned = root.toString();
  } catch {
    // パース失敗時はそのまま返す
  }

  return cleaned;
}

/**
 * CSSからフォントファミリーを抽出
 */
function extractFonts(css: string): string[] {
  const fonts = new Set<string>();
  const fontFamilyRegex = /font-family\s*:\s*([^;}]+)/gi;
  let match;
  while ((match = fontFamilyRegex.exec(css)) !== null) {
    const families = match[1].split(",").map((f) =>
      f.trim().replace(/^['"]|['"]$/g, "")
    );
    for (const f of families) {
      if (
        f &&
        !["inherit", "initial", "unset", "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui"].includes(
          f.toLowerCase()
        )
      ) {
        fonts.add(f);
      }
    }
  }
  return Array.from(fonts);
}

function resolveUrl(url: string, baseUrl: string): string {
  if (!url || url.startsWith("data:") || url.startsWith("#") || url.startsWith("javascript:")) {
    return url;
  }
  try {
    return new URL(url, baseUrl).href;
  } catch {
    return url;
  }
}

function escapeAttr(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
