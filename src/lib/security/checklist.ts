/**
 * 300項目チェックリストから静的サイト向けに選別した68項目の定義
 */

export type SecurityCategory =
  | "injection"
  | "file"
  | "client"
  | "header"
  | "info-leak"
  | "form";

export interface SecurityCheckDef {
  id: string;
  /** 元チェックリストの番号 */
  originalRef: string;
  name: string;
  category: SecurityCategory;
  description: string;
}

export const SECURITY_CHECKS: SecurityCheckDef[] = [
  // === カテゴリA: インジェクション ===
  { id: "A-01", originalRef: "#9", name: "HTMLインジェクション", category: "injection", description: "<img src=x onerror=alert(1)> をフォームやURL paramsに投入" },
  { id: "A-02", originalRef: "#10", name: "JSインジェクション", category: "injection", description: "<script>alert(1)</script> をDOM挿入箇所に投入" },
  { id: "A-03", originalRef: "#11", name: "CSSインジェクション", category: "injection", description: "</style><script>alert(1)</script> を投入" },
  { id: "A-04", originalRef: "#34", name: "HTMLサニタイズ", category: "injection", description: "各種エンティティをエスケープ確認" },
  { id: "A-05", originalRef: "#35", name: "出力エスケープ", category: "injection", description: "属性値へのペイロード投入" },
  { id: "A-06", originalRef: "#37", name: "反射型XSS", category: "injection", description: "URLクエリパラメータにscriptを付与" },
  { id: "A-07", originalRef: "#38", name: "格納型XSS", category: "injection", description: "フォーム入力に攻撃コードを投入" },
  { id: "A-08", originalRef: "#39", name: "DOMベースXSS", category: "injection", description: "location.hashにペイロード設定" },
  { id: "A-09", originalRef: "#40", name: "Markdownサニタイズ", category: "injection", description: "javascript:リンクの無効化確認" },

  // === カテゴリB: ファイル・パス ===
  { id: "B-01", originalRef: "#50", name: "パストラバーサル", category: "file", description: "/../../../etc/passwd をURLパスに付与" },
  { id: "B-02", originalRef: "#54", name: "バックアップファイル露出", category: "file", description: ".bak, .old, .swp 付きURLにアクセス" },
  { id: "B-03", originalRef: "#51", name: "ローカルファイル参照", category: "file", description: "file:///etc/passwd をsrc属性に設定" },
  { id: "B-04", originalRef: "#167", name: "ソースマップ露出", category: "file", description: "*.map ファイルへのアクセス試行" },
  { id: "B-05", originalRef: "#218", name: ".git露出", category: "file", description: "/.git/config へのアクセス試行" },
  { id: "B-06", originalRef: "#219", name: ".env露出", category: "file", description: "/.env, /.env.local へのアクセス試行" },
  { id: "B-07", originalRef: "#217", name: "ディレクトリ一覧", category: "file", description: "各ディレクトリURLにアクセス" },
  { id: "B-08", originalRef: "#168", name: "設定ファイル露出", category: "file", description: "/config.js, /settings.json 等にアクセス" },

  // === カテゴリC: ブラウザ制御 ===
  { id: "C-01", originalRef: "#151", name: "Clickjacking", category: "client", description: "X-Frame-Options / CSP frame-ancestors 確認" },
  { id: "C-02", originalRef: "#152", name: "CSP", category: "client", description: "Content-Security-Policy ヘッダー確認" },
  { id: "C-03", originalRef: "#153", name: "X-Frame-Options", category: "client", description: "ヘッダー値確認" },
  { id: "C-04", originalRef: "#154", name: "X-Content-Type-Options", category: "client", description: "nosniff 確認" },
  { id: "C-05", originalRef: "#155", name: "Referrer-Policy", category: "client", description: "ヘッダー値確認" },
  { id: "C-06", originalRef: "#156", name: "Permissions-Policy", category: "client", description: "ヘッダー値確認" },
  { id: "C-07", originalRef: "#157", name: "HSTS", category: "client", description: "Strict-Transport-Security 確認" },
  { id: "C-08", originalRef: "#158", name: "Mixed Content", category: "client", description: "HTTP参照がないか確認" },
  { id: "C-09", originalRef: "#161", name: "ローカルストレージ機密", category: "client", description: "localStorage使用状況確認" },
  { id: "C-10", originalRef: "#166", name: "エラーログ機密出力", category: "client", description: "console出力に機密がないか確認" },
  { id: "C-11", originalRef: "#167", name: "ソースマップ(JS)", category: "client", description: "JSファイル末尾の//# sourceMappingURL確認" },
  { id: "C-12", originalRef: "#169", name: "APIキー埋め込み", category: "client", description: "HTML/JS内のAPIキーパターン検索" },

  // === カテゴリD: HTTPレスポンス ===
  { id: "D-01", originalRef: "#192", name: "TRACE/OPTIONS公開", category: "header", description: "TRACE/OPTIONSメソッド確認" },
  { id: "D-02", originalRef: "#193", name: "不要HTTPメソッド", category: "header", description: "PUT/DELETE/PATCHリクエスト確認" },
  { id: "D-03", originalRef: "#195", name: "CORS設定", category: "header", description: "Access-Control-Allow-Origin確認" },
  { id: "D-04", originalRef: "#211", name: "バージョン情報", category: "header", description: "Server/X-Powered-Byヘッダー確認" },
  { id: "D-05", originalRef: "#212", name: "技術特定ヘッダー", category: "header", description: "技術情報を含むヘッダー検索" },
  { id: "D-06", originalRef: "#214", name: "エラーページ構成露出", category: "header", description: "404レスポンスにスタックトレースがないか" },
  { id: "D-07", originalRef: "#215", name: "デバッグモード", category: "header", description: "?debug=trueなどのパラメータ確認" },
  { id: "D-08", originalRef: "#209", name: "robots.txt機密パス", category: "header", description: "Disallowパスの公開確認" },
  { id: "D-09", originalRef: "#210", name: "sitemap.xml非公開URL", category: "header", description: "全URLの公開チェック" },
  { id: "D-10", originalRef: "#12", name: "HTTPヘッダー注入", category: "header", description: "ヘッダー値にCRLF挿入確認" },

  // === カテゴリE: 情報漏洩 ===
  { id: "E-01", originalRef: "#201", name: "管理画面URL", category: "info-leak", description: "/admin, /wp-admin 等にアクセス" },
  { id: "E-02", originalRef: "#213", name: "favicon技術特定", category: "info-leak", description: "faviconハッシュでCMS特定" },
  { id: "E-03", originalRef: "#216", name: "スタックトレース", category: "info-leak", description: "エラー時のトレース露出確認" },
  { id: "E-04", originalRef: "#218", name: ".git露出(深)", category: "info-leak", description: "/.git/HEAD, /.git/config 確認" },
  { id: "E-05", originalRef: "#219", name: ".env露出(深)", category: "info-leak", description: "複数の.envバリアント確認" },
  { id: "E-06", originalRef: "-", name: "package.json露出", category: "info-leak", description: "/package.json 確認" },
  { id: "E-07", originalRef: "-", name: "node_modules露出", category: "info-leak", description: "/node_modules/ 確認" },
  { id: "E-08", originalRef: "-", name: "HTMLコメント内機密", category: "info-leak", description: "コメント内のシークレット検索" },
  { id: "E-09", originalRef: "-", name: "JS内機密", category: "info-leak", description: "JSファイル内APIキー検索" },
  { id: "E-10", originalRef: "-", name: "メタデータ漏洩", category: "info-leak", description: "generator metaタグ確認" },

  // === カテゴリF: フォーム ===
  { id: "F-01", originalRef: "#144", name: "CSRF", category: "form", description: "CSRFトークンの存在確認" },
  { id: "F-02", originalRef: "#146", name: "GET状態変更", category: "form", description: "フォームがPOSTを使用しているか" },
  { id: "F-03", originalRef: "#29", name: "入力長制限", category: "form", description: "maxlength超過の入力テスト" },
  { id: "F-04", originalRef: "#31", name: "URL入力検証", category: "form", description: "javascript:alert(1)の投入テスト" },
  { id: "F-05", originalRef: "#32", name: "メール入力検証", category: "form", description: "不正形式メールの投入テスト" },
  { id: "F-06", originalRef: "#165", name: "オートコンプリート", category: "form", description: "パスワード欄のautocomplete確認" },
  { id: "F-07", originalRef: "#139", name: "Cookie Secure", category: "form", description: "Set-CookieのSecure属性確認" },
  { id: "F-08", originalRef: "#140", name: "Cookie HttpOnly", category: "form", description: "Set-CookieのHttpOnly属性確認" },
  { id: "F-09", originalRef: "#141", name: "Cookie SameSite", category: "form", description: "Set-CookieのSameSite属性確認" },
];

export function getChecksByCategory(
  category?: SecurityCategory | SecurityCategory[]
): SecurityCheckDef[] {
  if (!category) return SECURITY_CHECKS;
  const cats = Array.isArray(category) ? category : [category];
  return SECURITY_CHECKS.filter((c) => cats.includes(c.category));
}
