/** XSSペイロード */
export const XSS_PAYLOADS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)>',
  '"><script>alert(1)</script>',
  "' onmouseover='alert(1)'",
  '<a href="javascript:alert(1)">click</a>',
  '{{constructor.constructor("alert(1)")()}}',
  '<iframe src="javascript:alert(1)">',
  '<body onload=alert(1)>',
  '<input onfocus=alert(1) autofocus>',
];

/** パストラバーサルペイロード */
export const PATH_TRAVERSAL_PAYLOADS = [
  "/../../../etc/passwd",
  "/..\\..\\..\\windows\\system32\\config\\sam",
  "/%2e%2e/%2e%2e/etc/passwd",
  "/....//....//etc/passwd",
];

/** 機密ファイルパス */
export const SENSITIVE_PATHS = [
  "/.git/config",
  "/.git/HEAD",
  "/.env",
  "/.env.local",
  "/.env.production",
  "/.env.development",
  "/package.json",
  "/package-lock.json",
  "/node_modules/.package-lock.json",
  "/wp-admin/",
  "/admin/",
  "/administrator/",
  "/.htaccess",
  "/web.config",
  "/server.js",
  "/app.js",
  "/config.js",
  "/config.json",
  "/settings.json",
  "/backup.sql",
  "/dump.sql",
  "/db.sqlite",
  "/.vscode/settings.json",
  "/tsconfig.json",
  "/webpack.config.js",
  "/vite.config.js",
  "/.npmrc",
  "/.dockerenv",
  "/Dockerfile",
  "/docker-compose.yml",
  "/composer.json",
  "/Gemfile",
  "/.svn/entries",
  "/.DS_Store",
  "/thumbs.db",
  "/robots.txt",
  "/sitemap.xml",
  "/.well-known/security.txt",
];

/** APIキー・シークレットパターン */
export const SECRET_PATTERNS: Array<{ name: string; pattern: RegExp }> = [
  {
    name: "Generic API Key",
    pattern: /(?:api[_-]?key|apikey)\s*[:=]\s*['"][a-zA-Z0-9_\-]{20,}/gi,
  },
  {
    name: "Generic Secret/Token",
    pattern:
      /(?:secret|token|password|passwd|pwd)\s*[:=]\s*['"][^'"]{8,}/gi,
  },
  { name: "Stripe Key", pattern: /sk[-_](?:live|test)[-_][a-zA-Z0-9]{20,}/g },
  { name: "Google API Key", pattern: /AIza[a-zA-Z0-9_\-]{35}/g },
  { name: "GitHub Token", pattern: /ghp_[a-zA-Z0-9]{36}/g },
  { name: "Slack Token", pattern: /xox[bprs]-[a-zA-Z0-9\-]{10,}/g },
  {
    name: "Private Key",
    pattern: /-----BEGIN (?:RSA )?PRIVATE KEY-----/g,
  },
  {
    name: "AWS Key",
    pattern:
      /(?:aws_access_key_id|aws_secret_access_key)\s*=\s*.+/gi,
  },
  {
    name: "Bearer Token",
    pattern: /[Bb]earer\s+[a-zA-Z0-9_\-.~+/]{20,}/g,
  },
  {
    name: "Basic Auth",
    pattern: /[Bb]asic\s+[A-Za-z0-9+/=]{20,}/g,
  },
];

/** 管理画面パス */
export const ADMIN_PATHS = [
  "/admin",
  "/admin/",
  "/wp-admin",
  "/wp-admin/",
  "/wp-login.php",
  "/administrator",
  "/administrator/",
  "/dashboard",
  "/dashboard/",
  "/login",
  "/login/",
  "/cpanel",
  "/phpmyadmin",
  "/adminer.php",
];

/** デバッグパラメータ */
export const DEBUG_PARAMS = [
  "?debug=true",
  "?debug=1",
  "?XDEBUG_SESSION=1",
  "?trace=true",
  "?verbose=true",
  "?test=true",
];

/** セキュリティヘッダー */
export const REQUIRED_SECURITY_HEADERS: Array<{
  name: string;
  header: string;
  recommended: string;
  severity: "FAIL" | "WARN";
}> = [
  {
    name: "Content-Security-Policy",
    header: "content-security-policy",
    recommended: "default-src 'self'",
    severity: "FAIL",
  },
  {
    name: "X-Frame-Options",
    header: "x-frame-options",
    recommended: "DENY or SAMEORIGIN",
    severity: "FAIL",
  },
  {
    name: "X-Content-Type-Options",
    header: "x-content-type-options",
    recommended: "nosniff",
    severity: "FAIL",
  },
  {
    name: "Referrer-Policy",
    header: "referrer-policy",
    recommended: "strict-origin-when-cross-origin",
    severity: "WARN",
  },
  {
    name: "Permissions-Policy",
    header: "permissions-policy",
    recommended: "camera=(), microphone=(), geolocation=()",
    severity: "WARN",
  },
  {
    name: "Strict-Transport-Security",
    header: "strict-transport-security",
    recommended: "max-age=31536000; includeSubDomains",
    severity: "WARN",
  },
];
