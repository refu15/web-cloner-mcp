import * as cheerio from "cheerio";
import fs from "fs/promises";
import path from "path";
import http from "http";
import {
  XSS_PAYLOADS,
  PATH_TRAVERSAL_PAYLOADS,
  SENSITIVE_PATHS,
  SECRET_PATTERNS,
  ADMIN_PATHS,
  DEBUG_PARAMS,
  REQUIRED_SECURITY_HEADERS,
} from "./payloads";
import type { SecurityCategory } from "./checklist";

export interface AttackResult {
  id: string;
  name: string;
  category: SecurityCategory;
  status: "PASS" | "WARN" | "FAIL";
  detail: string;
  attackLog?: string;
  fixSuggestion?: string;
}

interface AttackContext {
  /** ローカルサーバーのベースURL */
  baseUrl: string;
  /** distディレクトリのパス */
  distDir: string;
  /** 全HTMLファイルの内容 */
  htmlFiles: Map<string, string>;
  /** 全JSファイルの内容 */
  jsFiles: Map<string, string>;
  /** 全CSSファイルの内容 */
  cssFiles: Map<string, string>;
}

// === HTTPリクエストヘルパー ===

async function httpGet(
  url: string,
  options?: { method?: string; headers?: Record<string, string> }
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: options?.method || "GET",
        headers: options?.headers,
        timeout: 5000,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") headers[k] = v;
            else if (Array.isArray(v)) headers[k] = v.join(", ");
          }
          resolve({ status: res.statusCode || 0, headers, body });
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    req.end();
  });
}

// === カテゴリA: インジェクション攻撃 ===

async function attackInjection(ctx: AttackContext): Promise<AttackResult[]> {
  const results: AttackResult[] = [];

  // A-01〜A-05: HTML/JS/CSS/サニタイズ/エスケープ — HTML内にペイロードがそのまま存在するか
  for (const [filename, html] of ctx.htmlFiles) {
    for (const payload of XSS_PAYLOADS) {
      if (html.includes(payload)) {
        results.push({
          id: "A-02",
          name: "JSインジェクション",
          category: "injection",
          status: "FAIL",
          detail: `${filename} にXSSペイロードがそのまま存在: ${payload.slice(0, 40)}`,
          attackLog: `File: ${filename}, Payload: ${payload}`,
          fixSuggestion: "該当箇所のHTMLエスケープ処理を追加",
        });
      }
    }
  }

  // インラインイベントハンドラの検出
  const eventAttrs = [
    "onclick", "onerror", "onload", "onmouseover", "onfocus",
    "onblur", "onsubmit", "onchange", "onkeyup", "onkeydown",
  ];
  let totalInlineEvents = 0;
  const inlineEventDetails: string[] = [];
  for (const [filename, html] of ctx.htmlFiles) {
    const $ = cheerio.load(html);
    for (const attr of eventAttrs) {
      $(`[${attr}]`).each(() => {
        totalInlineEvents++;
        inlineEventDetails.push(`${filename}: ${attr}`);
      });
    }
  }

  results.push({
    id: "A-01",
    name: "HTMLインジェクション（イベントハンドラ）",
    category: "injection",
    status: totalInlineEvents === 0 ? "PASS" : "FAIL",
    detail:
      totalInlineEvents === 0
        ? "インラインイベントハンドラなし"
        : `${totalInlineEvents}個のインラインイベントハンドラ検出`,
    attackLog: inlineEventDetails.slice(0, 10).join("\n"),
    fixSuggestion: "インラインイベントハンドラを除去し、外部JSに移行",
  });

  // javascript: URL の検出
  let jsUrlCount = 0;
  for (const [filename, html] of ctx.htmlFiles) {
    const $ = cheerio.load(html);
    $('a[href^="javascript:"]').each(() => { jsUrlCount++; });
  }

  results.push({
    id: "A-09",
    name: "javascript: URLリンク",
    category: "injection",
    status: jsUrlCount === 0 ? "PASS" : "FAIL",
    detail:
      jsUrlCount === 0
        ? "javascript: URLリンクなし"
        : `${jsUrlCount}個のjavascript: URLを検出`,
    fixSuggestion: "javascript: URLを# または適切なリンクに置換",
  });

  // DOM-based XSS リスク: innerHTML, document.write, eval の使用
  let dangerousDomCount = 0;
  const dangerousPatterns = [
    /\.innerHTML\s*=/g,
    /document\.write\s*\(/g,
    /eval\s*\(/g,
    /setTimeout\s*\(\s*['"`]/g,
    /setInterval\s*\(\s*['"`]/g,
  ];
  for (const [filename, js] of ctx.jsFiles) {
    for (const pat of dangerousPatterns) {
      const matches = js.match(pat);
      if (matches) dangerousDomCount += matches.length;
    }
  }
  // HTMLファイル内のインラインscriptも検査
  for (const [filename, html] of ctx.htmlFiles) {
    const $ = cheerio.load(html);
    $("script").each((_, el) => {
      const code = $(el).text();
      for (const pat of dangerousPatterns) {
        const matches = code.match(pat);
        if (matches) dangerousDomCount += matches.length;
      }
    });
  }

  results.push({
    id: "A-08",
    name: "DOMベースXSSリスク",
    category: "injection",
    status: dangerousDomCount === 0 ? "PASS" : "WARN",
    detail:
      dangerousDomCount === 0
        ? "危険なDOM操作なし"
        : `${dangerousDomCount}個の危険なDOM操作パターン検出 (innerHTML, eval等)`,
    fixSuggestion: "textContentやDOMPurifyを使用してサニタイズ",
  });

  // 結果がない場合のデフォルトPASS
  if (results.filter((r) => r.id.startsWith("A-")).length < 3) {
    results.push({
      id: "A-06",
      name: "反射型XSS",
      category: "injection",
      status: "PASS",
      detail: "静的サイトのためサーバーサイドの反射型XSSリスクは低い",
    });
  }

  return results;
}

// === カテゴリB: ファイル・パス攻撃 ===

async function attackFile(ctx: AttackContext): Promise<AttackResult[]> {
  const results: AttackResult[] = [];

  // B-01: パストラバーサル
  let traversalExposed = false;
  for (const payload of PATH_TRAVERSAL_PAYLOADS) {
    try {
      const res = await httpGet(`${ctx.baseUrl}${payload}`);
      if (res.status === 200 && res.body.length > 0) {
        traversalExposed = true;
        break;
      }
    } catch { /* timeout等 */ }
  }
  results.push({
    id: "B-01",
    name: "パストラバーサル",
    category: "file",
    status: traversalExposed ? "FAIL" : "PASS",
    detail: traversalExposed
      ? "パストラバーサルでファイルにアクセス可能"
      : "パストラバーサルはブロックされています",
    fixSuggestion: "サーバー設定でパストラバーサルを禁止",
  });

  // B-02〜B-08: 機密ファイルへのアクセス
  const exposedFiles: string[] = [];
  for (const sensitivePath of SENSITIVE_PATHS) {
    try {
      const res = await httpGet(`${ctx.baseUrl}${sensitivePath}`);
      if (res.status === 200 && res.body.length > 50) {
        exposedFiles.push(sensitivePath);
      }
    } catch { /* skip */ }
  }

  results.push({
    id: "B-05",
    name: "機密ファイル露出",
    category: "file",
    status: exposedFiles.length === 0 ? "PASS" : "FAIL",
    detail:
      exposedFiles.length === 0
        ? "機密ファイルへのアクセスはブロックされています"
        : `${exposedFiles.length}個の機密ファイルにアクセス可能`,
    attackLog: exposedFiles.join("\n"),
    fixSuggestion: "デプロイ対象から機密ファイルを除外。vercel.jsonでrewrites/headersを設定",
  });

  // B-04: ソースマップファイル
  const sourceMapFiles: string[] = [];
  const distFiles = await listFilesRecursive(ctx.distDir);
  for (const f of distFiles) {
    if (f.endsWith(".map")) sourceMapFiles.push(f);
  }
  results.push({
    id: "B-04",
    name: "ソースマップ露出",
    category: "file",
    status: sourceMapFiles.length === 0 ? "PASS" : "WARN",
    detail:
      sourceMapFiles.length === 0
        ? "ソースマップファイルなし"
        : `${sourceMapFiles.length}個のソースマップを検出`,
    attackLog: sourceMapFiles.join("\n"),
    fixSuggestion: ".mapファイルを削除し、JSファイル内のsourceMappingURLコメントを除去",
  });

  // B-07: ディレクトリ一覧
  let directoryListingExposed = false;
  try {
    const res = await httpGet(`${ctx.baseUrl}/`);
    if (res.body.includes("Index of") || res.body.includes("Directory listing")) {
      directoryListingExposed = true;
    }
  } catch { /* skip */ }
  results.push({
    id: "B-07",
    name: "ディレクトリ一覧",
    category: "file",
    status: directoryListingExposed ? "FAIL" : "PASS",
    detail: directoryListingExposed
      ? "ディレクトリ一覧が表示されます"
      : "ディレクトリ一覧は無効です",
    fixSuggestion: "ディレクトリ一覧を無効化",
  });

  return results;
}

// === カテゴリC: ブラウザ制御 ===

async function attackClient(ctx: AttackContext): Promise<AttackResult[]> {
  const results: AttackResult[] = [];

  // HTTPレスポンスヘッダー取得
  let headers: Record<string, string> = {};
  try {
    const res = await httpGet(ctx.baseUrl);
    headers = res.headers;
  } catch { /* skip */ }

  // C-01〜C-07: セキュリティヘッダー
  for (const req of REQUIRED_SECURITY_HEADERS) {
    const value = headers[req.header];
    results.push({
      id: `C-${REQUIRED_SECURITY_HEADERS.indexOf(req) + 1 < 10 ? "0" : ""}${REQUIRED_SECURITY_HEADERS.indexOf(req) + 1}`,
      name: req.name,
      category: "client",
      status: value ? "PASS" : req.severity,
      detail: value
        ? `${req.name}: ${value}`
        : `${req.name}ヘッダーが未設定 (推奨: ${req.recommended})`,
      fixSuggestion: value
        ? undefined
        : `vercel.jsonにheaders設定を追加: "${req.header}": "${req.recommended}"`,
    });
  }

  // C-08: Mixed Content
  let mixedContentCount = 0;
  const mixedUrls: string[] = [];
  for (const [filename, html] of ctx.htmlFiles) {
    const $ = cheerio.load(html);
    $("[src], [href], link[href]").each((_, el) => {
      const url = $(el).attr("src") || $(el).attr("href") || "";
      if (url.startsWith("http://") && !url.includes("localhost")) {
        mixedContentCount++;
        mixedUrls.push(`${filename}: ${url.slice(0, 60)}`);
      }
    });
  }
  results.push({
    id: "C-08",
    name: "Mixed Content",
    category: "client",
    status: mixedContentCount === 0 ? "PASS" : "WARN",
    detail:
      mixedContentCount === 0
        ? "HTTP参照なし"
        : `${mixedContentCount}個のHTTPリソース参照`,
    attackLog: mixedUrls.slice(0, 5).join("\n"),
    fixSuggestion: "HTTPリンクをHTTPSまたは相対パスに変換",
  });

  // C-11: ソースマップ参照
  let sourcemapRefCount = 0;
  for (const [filename, js] of ctx.jsFiles) {
    if (js.includes("//# sourceMappingURL=")) sourcemapRefCount++;
  }
  results.push({
    id: "C-11",
    name: "ソースマップ参照",
    category: "client",
    status: sourcemapRefCount === 0 ? "PASS" : "WARN",
    detail:
      sourcemapRefCount === 0
        ? "ソースマップ参照なし"
        : `${sourcemapRefCount}個のJSファイルにsourceMappingURL参照`,
    fixSuggestion: "//# sourceMappingURL= コメントを除去",
  });

  // C-12: APIキー埋め込み
  const secretFinds: string[] = [];
  for (const [filename, content] of [
    ...ctx.htmlFiles,
    ...ctx.jsFiles,
  ]) {
    for (const sp of SECRET_PATTERNS) {
      sp.pattern.lastIndex = 0;
      const matches = content.match(sp.pattern);
      if (matches) {
        for (const m of matches) {
          secretFinds.push(`${filename}: [${sp.name}] ${m.slice(0, 40)}...`);
        }
      }
    }
  }
  results.push({
    id: "C-12",
    name: "APIキー/シークレット埋め込み",
    category: "client",
    status: secretFinds.length === 0 ? "PASS" : "FAIL",
    detail:
      secretFinds.length === 0
        ? "APIキー/シークレットは検出されませんでした"
        : `${secretFinds.length}個のシークレットパターンを検出`,
    attackLog: secretFinds.slice(0, 10).join("\n"),
    fixSuggestion: "APIキーをサーバーサイドまたは環境変数に移動。人間による確認が必要",
  });

  return results;
}

// === カテゴリD: HTTPレスポンス ===

async function attackHeader(ctx: AttackContext): Promise<AttackResult[]> {
  const results: AttackResult[] = [];

  // D-01: TRACE/OPTIONS
  for (const method of ["TRACE", "OPTIONS"]) {
    let allowed = false;
    try {
      const res = await httpGet(ctx.baseUrl, { method });
      if (res.status < 400) allowed = true;
    } catch { /* blocked */ }
    results.push({
      id: method === "TRACE" ? "D-01a" : "D-01b",
      name: `${method}メソッド`,
      category: "header",
      status: allowed ? (method === "TRACE" ? "FAIL" : "WARN") : "PASS",
      detail: allowed ? `${method}メソッドが有効` : `${method}メソッドは無効`,
      fixSuggestion: allowed ? `${method}メソッドを無効化` : undefined,
    });
  }

  // D-02: PUT/DELETE/PATCH
  for (const method of ["PUT", "DELETE", "PATCH"]) {
    let allowed = false;
    try {
      const res = await httpGet(ctx.baseUrl, { method });
      if (res.status < 400) allowed = true;
    } catch { /* blocked */ }
    if (allowed) {
      results.push({
        id: "D-02",
        name: `不要HTTPメソッド(${method})`,
        category: "header",
        status: "WARN",
        detail: `${method}メソッドが許可されています`,
        fixSuggestion: "不要なHTTPメソッドを405で返却するよう設定",
      });
    }
  }
  if (!results.find((r) => r.id === "D-02")) {
    results.push({
      id: "D-02",
      name: "不要HTTPメソッド",
      category: "header",
      status: "PASS",
      detail: "PUT/DELETE/PATCHは無効です",
    });
  }

  // D-04: Server/X-Powered-By
  let serverHeader = "";
  let poweredBy = "";
  try {
    const res = await httpGet(ctx.baseUrl);
    serverHeader = res.headers["server"] || "";
    poweredBy = res.headers["x-powered-by"] || "";
  } catch { /* skip */ }

  results.push({
    id: "D-04",
    name: "バージョン情報露出",
    category: "header",
    status: !serverHeader && !poweredBy ? "PASS" : "WARN",
    detail:
      !serverHeader && !poweredBy
        ? "Server/X-Powered-Byヘッダーなし"
        : `Server: "${serverHeader}", X-Powered-By: "${poweredBy}"`,
    fixSuggestion: "Serverヘッダーとx-powered-byヘッダーを除去",
  });

  // D-06: 404エラーページのスタックトレース
  let errorExposed = false;
  try {
    const res = await httpGet(`${ctx.baseUrl}/nonexistent-page-test-404`);
    const body = res.body.toLowerCase();
    if (
      body.includes("stack trace") ||
      body.includes("traceback") ||
      body.includes("at module") ||
      body.includes("node_modules") ||
      body.includes("error at")
    ) {
      errorExposed = true;
    }
  } catch { /* skip */ }
  results.push({
    id: "D-06",
    name: "エラーページ構成露出",
    category: "header",
    status: errorExposed ? "FAIL" : "PASS",
    detail: errorExposed
      ? "404ページにスタックトレースが露出"
      : "エラーページにスタックトレースなし",
    fixSuggestion: "カスタム404ページを設定し、技術的詳細を非表示に",
  });

  // D-07: デバッグモード
  let debugExposed = false;
  for (const param of DEBUG_PARAMS) {
    try {
      const normalRes = await httpGet(ctx.baseUrl);
      const debugRes = await httpGet(`${ctx.baseUrl}${param}`);
      if (
        debugRes.status === 200 &&
        debugRes.body.length > normalRes.body.length * 1.5
      ) {
        debugExposed = true;
        break;
      }
    } catch { /* skip */ }
  }
  results.push({
    id: "D-07",
    name: "デバッグモード",
    category: "header",
    status: debugExposed ? "FAIL" : "PASS",
    detail: debugExposed
      ? "デバッグパラメータで追加情報が露出"
      : "デバッグモードは無効です",
    fixSuggestion: "デバッグモードを無効化",
  });

  return results;
}

// === カテゴリE: 情報漏洩 ===

async function attackInfoLeak(ctx: AttackContext): Promise<AttackResult[]> {
  const results: AttackResult[] = [];

  // E-01: 管理画面URL
  const adminExposed: string[] = [];
  for (const adminPath of ADMIN_PATHS) {
    try {
      const res = await httpGet(`${ctx.baseUrl}${adminPath}`);
      if (res.status === 200 && res.body.length > 100) {
        adminExposed.push(adminPath);
      }
    } catch { /* skip */ }
  }
  results.push({
    id: "E-01",
    name: "管理画面URL",
    category: "info-leak",
    status: adminExposed.length === 0 ? "PASS" : "WARN",
    detail:
      adminExposed.length === 0
        ? "管理画面URLは検出されませんでした"
        : `${adminExposed.length}個の管理画面URLにアクセス可能`,
    attackLog: adminExposed.join("\n"),
  });

  // E-08: HTMLコメント内の機密情報
  const commentSecrets: string[] = [];
  for (const [filename, html] of ctx.htmlFiles) {
    const commentPattern = /<!--([\s\S]*?)-->/g;
    let match;
    while ((match = commentPattern.exec(html)) !== null) {
      const comment = match[1];
      for (const sp of SECRET_PATTERNS) {
        sp.pattern.lastIndex = 0;
        if (sp.pattern.test(comment)) {
          commentSecrets.push(
            `${filename}: [${sp.name}] ${comment.trim().slice(0, 50)}...`
          );
        }
      }
      // 追加: TODO, FIXME, HACK, password, secret 等のキーワード
      if (/(?:password|secret|key|token|credential|TODO|FIXME|HACK)/i.test(comment)) {
        commentSecrets.push(
          `${filename}: [Keyword] ${comment.trim().slice(0, 50)}...`
        );
      }
    }
  }
  results.push({
    id: "E-08",
    name: "HTMLコメント内機密",
    category: "info-leak",
    status: commentSecrets.length === 0 ? "PASS" : "FAIL",
    detail:
      commentSecrets.length === 0
        ? "HTMLコメント内に機密情報なし"
        : `${commentSecrets.length}個の危険なコメントを検出`,
    attackLog: commentSecrets.slice(0, 10).join("\n"),
    fixSuggestion: "本番ビルドからHTMLコメントを除去",
  });

  // E-09: JS内機密（C-12と重複だが情報漏洩観点）
  // C-12で実施済みなのでスキップ

  // E-10: メタデータ漏洩
  const generatorMeta: string[] = [];
  for (const [filename, html] of ctx.htmlFiles) {
    const $ = cheerio.load(html);
    $('meta[name="generator"]').each((_, el) => {
      const content = $(el).attr("content") || "";
      generatorMeta.push(`${filename}: ${content}`);
    });
  }
  results.push({
    id: "E-10",
    name: "メタデータ漏洩",
    category: "info-leak",
    status: generatorMeta.length === 0 ? "PASS" : "WARN",
    detail:
      generatorMeta.length === 0
        ? "generator metaタグなし"
        : `${generatorMeta.length}個のgenerator metaを検出`,
    attackLog: generatorMeta.join("\n"),
    fixSuggestion: "不要なgenerator metaタグを削除",
  });

  return results;
}

// === カテゴリF: フォーム攻撃 ===

async function attackForm(ctx: AttackContext): Promise<AttackResult[]> {
  const results: AttackResult[] = [];

  let totalForms = 0;
  let getMethodForms = 0;
  let noCsrfForms = 0;
  let passwordNoAutocomplete = 0;
  let totalPasswordFields = 0;

  for (const [filename, html] of ctx.htmlFiles) {
    const $ = cheerio.load(html);

    $("form").each((_, form) => {
      totalForms++;
      const method = ($(form).attr("method") || "get").toLowerCase();
      if (method === "get") getMethodForms++;

      // CSRF: hidden input with token-like name
      const hasToken = $(form)
        .find('input[type="hidden"]')
        .toArray()
        .some((el) => {
          const name = ($(el).attr("name") || "").toLowerCase();
          return (
            name.includes("csrf") ||
            name.includes("token") ||
            name.includes("_token") ||
            name.includes("authenticity")
          );
        });
      if (!hasToken) noCsrfForms++;
    });

    $('input[type="password"]').each((_, el) => {
      totalPasswordFields++;
      const autocomplete = $(el).attr("autocomplete");
      if (!autocomplete || autocomplete !== "off") {
        passwordNoAutocomplete++;
      }
    });
  }

  if (totalForms === 0) {
    results.push({
      id: "F-00",
      name: "フォーム検出",
      category: "form",
      status: "PASS",
      detail: "フォームなし（フォーム関連チェックはスキップ）",
    });
    return results;
  }

  results.push({
    id: "F-01",
    name: "CSRF",
    category: "form",
    status: noCsrfForms === 0 ? "PASS" : "WARN",
    detail:
      noCsrfForms === 0
        ? "全フォームにCSRFトークンあり"
        : `${noCsrfForms}/${totalForms}個のフォームにCSRFトークンなし（静的サイトでは限定的リスク）`,
    fixSuggestion: "バックエンド連携時にCSRFトークンを追加",
  });

  results.push({
    id: "F-02",
    name: "GET状態変更",
    category: "form",
    status: getMethodForms === 0 ? "PASS" : "WARN",
    detail:
      getMethodForms === 0
        ? "全フォームがPOSTメソッドを使用"
        : `${getMethodForms}個のフォームがGETメソッドを使用`,
    fixSuggestion: "状態変更するフォームはPOSTメソッドに変更",
  });

  if (totalPasswordFields > 0) {
    results.push({
      id: "F-06",
      name: "パスワード欄autocomplete",
      category: "form",
      status: passwordNoAutocomplete === 0 ? "PASS" : "WARN",
      detail:
        passwordNoAutocomplete === 0
          ? "全パスワード欄にautocomplete=off設定済み"
          : `${passwordNoAutocomplete}個のパスワード欄にautocomplete=off未設定`,
      fixSuggestion: 'パスワード欄にautocomplete="off"を追加',
    });
  }

  // Cookie チェック（レスポンスヘッダーから）
  try {
    const res = await httpGet(ctx.baseUrl);
    const setCookie = res.headers["set-cookie"] || "";
    if (setCookie) {
      const hasSecure = /secure/i.test(setCookie);
      const hasHttpOnly = /httponly/i.test(setCookie);
      const hasSameSite = /samesite/i.test(setCookie);

      results.push({
        id: "F-07",
        name: "Cookie Secure",
        category: "form",
        status: hasSecure ? "PASS" : "WARN",
        detail: hasSecure
          ? "Secure属性あり"
          : "Set-CookieにSecure属性がありません",
        fixSuggestion: "Cookie設定にSecure属性を追加",
      });
      results.push({
        id: "F-08",
        name: "Cookie HttpOnly",
        category: "form",
        status: hasHttpOnly ? "PASS" : "WARN",
        detail: hasHttpOnly
          ? "HttpOnly属性あり"
          : "Set-CookieにHttpOnly属性がありません",
        fixSuggestion: "Cookie設定にHttpOnly属性を追加",
      });
      results.push({
        id: "F-09",
        name: "Cookie SameSite",
        category: "form",
        status: hasSameSite ? "PASS" : "WARN",
        detail: hasSameSite
          ? "SameSite属性あり"
          : "Set-CookieにSameSite属性がありません",
        fixSuggestion: "Cookie設定にSameSite=Laxを追加",
      });
    }
  } catch { /* no cookies */ }

  return results;
}

// === メインエクスポート ===

export async function runSecurityAttacks(
  baseUrl: string,
  distDir: string,
  categories?: SecurityCategory[]
): Promise<AttackResult[]> {
  // ファイル読み込み
  const allFiles = await listFilesRecursive(distDir);
  const htmlFiles = new Map<string, string>();
  const jsFiles = new Map<string, string>();
  const cssFiles = new Map<string, string>();

  for (const f of allFiles) {
    const rel = path.relative(distDir, f);
    const content = await fs.readFile(f, "utf-8");
    if (f.endsWith(".html") || f.endsWith(".htm")) htmlFiles.set(rel, content);
    else if (f.endsWith(".js")) jsFiles.set(rel, content);
    else if (f.endsWith(".css")) cssFiles.set(rel, content);
  }

  const ctx: AttackContext = { baseUrl, distDir, htmlFiles, jsFiles, cssFiles };

  const cats = categories || [
    "injection",
    "file",
    "client",
    "header",
    "info-leak",
    "form",
  ];

  const results: AttackResult[] = [];

  for (const cat of cats) {
    switch (cat) {
      case "injection":
        results.push(...(await attackInjection(ctx)));
        break;
      case "file":
        results.push(...(await attackFile(ctx)));
        break;
      case "client":
        results.push(...(await attackClient(ctx)));
        break;
      case "header":
        results.push(...(await attackHeader(ctx)));
        break;
      case "info-leak":
        results.push(...(await attackInfoLeak(ctx)));
        break;
      case "form":
        results.push(...(await attackForm(ctx)));
        break;
    }
  }

  return results;
}

// === ユーティリティ ===

async function listFilesRecursive(dir: string): Promise<string[]> {
  const files: string[] = [];
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await listFilesRecursive(full)));
      } else {
        files.push(full);
      }
    }
  } catch { /* directory doesn't exist */ }
  return files;
}
