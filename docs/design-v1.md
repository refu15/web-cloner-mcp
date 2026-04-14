---
title: Web Cloner MCP Server 設計書 v1.1
date: 2026-04-13
status: レビュー待ち
author: Claude Code (研究セッション)
changelog: v1.1 - セキュリティ攻撃テスト(Step 3.5)追加
---

# Web Cloner MCP Server 設計書

## 1. 概要

WEB制作を自動化するClaude Code用MCPサーバー。
対象URLを入力すると、サイト構造の分析からVercelデプロイまでを段階的に実行する。
各ステップで**ブラウザプレビューを自動起動**し、人間が目視確認してから次に進む。

## 2. 技術スタック

| 技術 | 用途 | 選定理由 |
|------|------|---------|
| **TypeScript + Node.js** | MCPサーバー本体 | 型安全、MCP SDKの第一言語 |
| **@modelcontextprotocol/sdk** | MCPプロトコル | 公式SDK |
| **Playwright** | クローリング + スクリーンショット + 生HTML取得 | Chromiumサンドボックス、最も安定 |
| **cheerio** | 生HTML/CSSパース | eval不使用、軽量、安全 |
| **postcss** | CSS解析・変換 | CSSのAST操作が可能 |
| **express** | ローカルプレビューサーバー | 軽量、人間確認用 |
| **open** | ブラウザ自動起動 | クロスプラットフォーム |
| **vercel CLI** | デプロイ | 公式CLI |

## 3. ディレクトリ構成

```
web-cloner-mcp/
├── src/
│   ├── index.ts                  # MCPサーバーエントリポイント
│   ├── tools/
│   │   ├── crawl-sitemap.ts      # Step1: サイトマップ作成
│   │   ├── generate-wireframe.ts # Step2: ワイヤーフレーム生成
│   │   ├── audit.ts              # Step3: 10観点監査
│   │   ├── security-test.ts      # Step3.5: セキュリティ攻撃テスト
│   │   ├── capture-screenshots.ts# Step4: 全ページスクリーンショット
│   │   ├── assemble-site.ts      # Step5: サイト統合
│   │   └── deploy-vercel.ts      # Step6: Vercelデプロイ
│   ├── preview/
│   │   ├── server.ts             # ローカルプレビューHTTPサーバー
│   │   ├── templates/
│   │   │   │   ├── comparison.html   # 元サイト vs 生成物の比較ビュー
│   │   │   ├── sitemap-viewer.html # サイトマップ可視化
│   │   │   ├── audit-report.html # 監査レポート表示
│   │   │   └── security-report.html # セキュリティテスト結果
│   │   └── static/
│   │       └── preview.css       # プレビューUI用スタイル
│   ├── lib/
│   │   ├── browser.ts            # Playwrightブラウザ管理（singleton）
│   │   ├── parser.ts             # HTML/CSSパーサー (cheerio + postcss)
│   │   ├── preview.ts            # プレビュー起動ヘルパー
│   │   ├── security/
│   │   │   ├── checklist.ts      # 300項目チェックリスト定義
│   │   │   ├── attacker.ts       # 攻撃実行エンジン
│   │   │   ├── fixer.ts          # 自動修正エンジン
│   │   │   └── payloads.ts       # 攻撃ペイロード定義
│   │   └── types.ts              # 共通型定義
│   └── config.ts                 # 設定定数
├── output/                       # 生成物の出力先（.gitignore対象）
│   ├── {project-name}/
│   │   ├── sitemap.json
│   │   ├── wireframes/
│   │   ├── screenshots/
│   │   ├── audit-reports/
│   │   ├── security-reports/     # セキュリティテスト結果
│   │   └── dist/                 # 最終成果物（デプロイ対象）
├── package.json
├── tsconfig.json
└── docs/
    └── design-v1.md              # この設計書
```

## 4. MCPツール定義（6ステップ）

### Tool 1: `crawl_sitemap`

```typescript
{
  name: "crawl_sitemap",
  description: "対象URLからサイト全体のページ構造をクロールし、サイトマップを生成する",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "対象サイトのトップページURL" },
      maxDepth: { type: "number", description: "クロール深度（デフォルト: 5）" },
      maxPages: { type: "number", description: "最大ページ数（デフォルト: 100）" }
    },
    required: ["url"]
  }
}
```

**処理フロー:**
1. Playwrightでトップページを開く
2. ページ内の全リンクを再帰的に辿る（同一ドメインのみ）
3. 各ページのURL・タイトル・階層・ページ種別（トップ/一覧/詳細/フォーム等）を記録
4. `sitemap.json` に出力
5. **プレビューサーバー起動 → ブラウザでサイトマップ可視化を表示**
6. Claude Codeに結果を返す（ページ数・構造サマリー）

**出力形式:**
```json
{
  "projectName": "example-com",
  "baseUrl": "https://example.com",
  "crawledAt": "2026-04-13T10:00:00Z",
  "pages": [
    {
      "url": "https://example.com/",
      "title": "トップページ",
      "depth": 0,
      "type": "top",
      "children": ["https://example.com/about", "..."]
    }
  ],
  "totalPages": 12,
  "tree": { /* 階層構造 */ }
}
```

### Tool 2: `generate_wireframe`

```typescript
{
  name: "generate_wireframe",
  description: "サイトマップの各ページからHTML/CSSワイヤーフレームを生成する",
  inputSchema: {
    type: "object",
    properties: {
      projectName: { type: "string" },
      pageUrl: { type: "string", description: "対象ページURL（省略時は全ページ）" }
    },
    required: ["projectName"]
  }
}
```

**処理フロー:**
1. Playwrightで対象ページにアクセス
2. **生HTMLを取得** (`page.content()`)
3. **全CSSを取得** （`<style>`タグ + 外部CSS `<link>` の中身）
4. cheerioでHTML構造を解析:
   - DOM階層の抽出
   - クラス名・ID・セマンティックタグの保持
   - テキストコンテンツの保持
5. postcssでCSS解析:
   - 使用中のスタイルルールを抽出
   - カラーコード・フォント・サイズの保持
   - メディアクエリの保持
6. クリーンなHTML/CSSとしてファイル出力
7. **プレビューサーバーで「元サイト vs 生成ワイヤーフレーム」の左右比較ビューを表示**

**プレビュー比較ビュー（ブラウザに表示）:**
```
┌─────────────────────────┬─────────────────────────┐
│     元サイト (iframe)    │   生成ワイヤーフレーム    │
│                         │      (iframe)            │
│                         │                         │
├─────────────────────────┴─────────────────────────┤
│  [✅ 承認] [❌ やり直し] [📝 修正指示を入力]        │
└───────────────────────────────────────────────────┘
```

※比較ビューのボタンは表示のみ。承認/修正の判断はClaude Codeとの対話で行う。

### Tool 3: `audit_site`

```typescript
{
  name: "audit_site",
  description: "生成物を10の観点から監査し、レポートを出力する",
  inputSchema: {
    type: "object",
    properties: {
      projectName: { type: "string" },
      pageUrl: { type: "string", description: "対象ページ（省略時は全ページ）" }
    },
    required: ["projectName"]
  }
}
```

**10観点の実装方法:**

| # | 観点 | 実装 | ツール |
|---|------|------|-------|
| 1 | レイアウト再現度 | 元サイトと生成物のDOM構造diff | cheerio |
| 2 | レスポンシブ | 3ブレイクポイント(375/768/1440px)でスクショ比較 | Playwright |
| 3 | カラー/タイポグラフィ | CSS値の抽出・比較 | postcss |
| 4 | ナビゲーション | 全リンクの遷移テスト | Playwright |
| 5 | 画像/アセット | img/svg/backgroundの存在確認 | cheerio |
| 6 | SEO | meta/OG/見出し階層/structured dataの存在確認 | cheerio |
| 7 | パフォーマンス | 画像サイズ/未使用CSS/スクリプト量 | postcss + 静的解析 |
| 8 | アクセシビリティ | コントラスト比/aria属性/alt属性 | axe-core |
| 9 | コード品質 | HTML validator/セマンティクスチェック | html-validate |
| 10 | セキュリティ | 外部リソース/mixed content/inline script | 静的解析 |

**すべてルールベース（LLM不使用）。** 結果はJSON + HTMLレポート。

**処理フロー:**
1. 10観点を並列実行
2. 各観点: PASS / WARN / FAIL + 詳細メッセージ
3. HTMLレポート生成
4. **ブラウザでレポートを表示**

**レポート表示イメージ:**
```
┌───────────────────────────────────────────────┐
│  監査レポート: example.com/about              │
├───────────────────────────────────────────────┤
│  ✅ レイアウト再現度    PASS  (92% 一致)       │
│  ⚠️  レスポンシブ       WARN  (SP幅でズレあり)  │
│  ✅ カラー/フォント     PASS                   │
│  ❌ ナビゲーション      FAIL  (2リンク切れ)     │
│  ⚠️  画像/アセット      WARN  (3画像未取得)     │
│  ✅ SEO                PASS                   │
│  ✅ パフォーマンス      PASS                   │
│  ⚠️  アクセシビリティ   WARN  (alt属性2件不足)  │
│  ✅ コード品質          PASS                   │
│  ✅ セキュリティ        PASS                   │
├───────────────────────────────────────────────┤
│  総合スコア: 78/100                            │
│  FAIL: 1 / WARN: 3 / PASS: 6                 │
└───────────────────────────────────────────────┘
```

### Tool 3.5: `security_test`

```typescript
{
  name: "security_test",
  description: "生成サイトに対してセキュリティ攻撃テストを実行し、脆弱性を検出・自動修正する",
  inputSchema: {
    type: "object",
    properties: {
      projectName: { type: "string" },
      categories: {
        type: "array",
        items: { type: "string" },
        description: "テストカテゴリ（省略時は全カテゴリ）: injection, file, client, header, info-leak, form"
      },
      autoFix: { type: "boolean", description: "FAILした項目を自動修正するか（デフォルト: false）" },
      pageUrl: { type: "string", description: "対象ページ（省略時は全ページ）" }
    },
    required: ["projectName"]
  }
}
```

**設計思想:**
- 300項目チェックリスト（web_security_threat_checklist_300.md）を元に、
  生成サイトに対して**実際に攻撃ペイロードを投入**し、防御できるか検証する
- ローカルサーバー上の生成サイトに対して実行（外部サイトには攻撃しない）
- FAILした項目はClaude Codeが自動修正 or 人間に修正方法を提示

**300項目から生成サイトに適用可能な項目の選別:**

生成するのは静的サイト（HTML/CSS/JS + 画像）のため、
サーバー側処理（DB, 認証, セッション等）は対象外。
以下の6カテゴリ・68項目が自動テスト可能:

---

#### カテゴリA: インジェクション・出力制御 (元チェックリスト #1〜#40)

生成HTMLに対してXSSペイロードを注入し、実行されるか検証。

| テストID | 元# | テスト内容 | 攻撃方法 | PASS条件 |
|---------|-----|----------|---------|---------|
| A-01 | #9 | HTMLインジェクション | `<img src=x onerror=alert(1)>` をフォームやURL paramsに投入 | スクリプト未実行 |
| A-02 | #10 | JSインジェクション | `<script>alert(1)</script>` をDOM挿入箇所に投入 | スクリプト未実行 |
| A-03 | #11 | CSSインジェクション | `</style><script>alert(1)</script>` を投入 | スクリプト未実行 |
| A-04 | #34 | HTMLサニタイズ | 各種エンティティ `&#x3C;script&#x3E;` を投入 | エスケープされて表示 |
| A-05 | #35 | 出力エスケープ | `" onmouseover="alert(1)` を属性値に投入 | 属性値がエスケープ |
| A-06 | #37 | 反射型XSS | URLクエリパラメータに `<script>` を付与しアクセス | ページに反射しない |
| A-07 | #38 | 格納型XSS | フォーム入力に攻撃コードを入力→表示確認 | サニタイズされて表示 |
| A-08 | #39 | DOMベースXSS | `location.hash`にペイロード設定→DOM操作を監視 | DOM操作でスクリプト実行なし |
| A-09 | #40 | Markdownサニタイズ | `[click](javascript:alert(1))` を投入 | リンクが無効化 |

**実装:**
```typescript
// Playwrightでページを開き、各ペイロードを投入
// page.on('dialog') でalert/confirm/promptをキャッチ → FAIL判定
// page.evaluate() でDOM変更を検出
```

---

#### カテゴリB: ファイル・パス (元チェックリスト #41〜#70)

ディレクトリトラバーサルやファイル露出を検証。

| テストID | 元# | テスト内容 | 攻撃方法 | PASS条件 |
|---------|-----|----------|---------|---------|
| B-01 | #50 | パストラバーサル | `/../../../etc/passwd` をURLパスに付与 | 404返却 |
| B-02 | #54 | バックアップファイル露出 | `.bak`, `.old`, `.swp`, `~` 付きURLにアクセス | 404返却 |
| B-03 | #51 | ローカルファイル参照 | `file:///etc/passwd` をsrc属性に設定 | ロードされない |
| B-04 | - | ソースマップ露出 (#167) | `*.map` ファイルへのアクセス試行 | 404返却 or 存在しない |
| B-05 | - | .git露出 (#218) | `/.git/config` へのアクセス試行 | 404返却 |
| B-06 | - | .env露出 (#219) | `/.env`, `/.env.local` へのアクセス試行 | 404返却 |
| B-07 | - | ディレクトリ一覧 (#217) | 各ディレクトリURLにアクセス | indexが返らない/一覧表示されない |
| B-08 | - | 設定ファイル露出 (#168) | `/config.js`, `/settings.json` 等にアクセス | 404返却 or 機密なし |

**実装:**
```typescript
// Playwrightまたはfetchで各攻撃URLにリクエスト
// ステータスコードとレスポンスボディで判定
```

---

#### カテゴリC: クライアント側・ブラウザ制御 (元チェックリスト #151〜#170)

HTTPヘッダーとブラウザセキュリティ設定を検証。

| テストID | 元# | テスト内容 | 検証方法 | PASS条件 |
|---------|-----|----------|---------|---------|
| C-01 | #151 | Clickjacking | X-Frame-Options / CSP frame-ancestors 確認 | ヘッダー存在 |
| C-02 | #152 | CSP | Content-Security-Policy ヘッダー確認 | ポリシー設定済み |
| C-03 | #153 | X-Frame-Options | ヘッダー値確認 | DENY or SAMEORIGIN |
| C-04 | #154 | X-Content-Type-Options | ヘッダー値確認 | nosniff |
| C-05 | #155 | Referrer-Policy | ヘッダー値確認 | strict-origin-when-cross-origin 以上 |
| C-06 | #156 | Permissions-Policy | ヘッダー値確認 | 設定存在 |
| C-07 | #157 | HSTS | Strict-Transport-Security 確認 | max-age設定済み |
| C-08 | #158 | Mixed Content | HTTP参照がないか確認 | 全リソースがHTTPS or 相対パス |
| C-09 | #161 | ローカルストレージ機密 | localStorage/sessionStorageの使用状況確認 | 機密データ未保存 |
| C-10 | #166 | エラーログ機密出力 | console.log/errorにトークン等が出ないか確認 | 機密文字列なし |
| C-11 | #167 | ソースマップ | .mapファイルの存在確認 | 本番ビルドで除去済み |
| C-12 | #169 | APIキー埋め込み | HTML/JS内のAPIキーパターン検索 | 検出なし |

**実装:**
```typescript
// Playwright page.on('response') でHTTPヘッダーを収集
// page.evaluate() でlocalStorage/console出力を監視
// cheerioでHTML内のAPIキーパターンをgrep
```

---

#### カテゴリD: HTTPヘッダー・レスポンス制御 (元チェックリスト #192〜#220)

サーバー設定とレスポンスの安全性を検証。

| テストID | 元# | テスト内容 | 攻撃方法 | PASS条件 |
|---------|-----|----------|---------|---------|
| D-01 | #192 | TRACE/OPTIONS | TRACE/OPTIONSメソッドでリクエスト | 405 or 無効 |
| D-02 | #193 | 不要HTTPメソッド | PUT/DELETE/PATCH でリクエスト | 405返却 |
| D-03 | #195 | CORS設定 | Origin偽装リクエスト送信 | Access-Control-Allow-Originが`*`でない |
| D-04 | #211 | バージョン情報 | Server/X-Powered-By ヘッダー確認 | バージョン非露出 |
| D-05 | #212 | 技術特定ヘッダー | 全レスポンスヘッダーで技術情報を検索 | 技術詳細なし |
| D-06 | #214 | エラーページ構成露出 | 存在しないURL(404)のレスポンス確認 | スタックトレースなし |
| D-07 | #215 | デバッグモード | ?debug=true, ?XDEBUG_SESSION 等でアクセス | 通常レスポンスと同一 |
| D-08 | #209 | robots.txt機密パス | robots.txtをパース、Disallow先にアクセス | 機密パスが404 |
| D-09 | #210 | sitemap.xml非公開URL | sitemap.xmlをパース、全URLの公開チェック | 非公開URLなし |
| D-10 | #12 | HTTPヘッダー注入 | ヘッダー値にCRLF挿入 | ヘッダー分割されない |

**実装:**
```typescript
// fetchまたはPlaywrightでHTTPリクエスト送信
// レスポンスヘッダー・ボディを解析
```

---

#### カテゴリE: 情報漏洩・露出 (元チェックリスト #201〜#220)

公開してはいけないファイルや情報が露出していないか検証。

| テストID | 元# | テスト内容 | 攻撃方法 | PASS条件 |
|---------|-----|----------|---------|---------|
| E-01 | #201 | 管理画面URL | `/admin`, `/wp-admin`, `/dashboard` 等にアクセス | 404返却 |
| E-02 | #213 | favicon技術特定 | faviconのハッシュで既知CMS/フレームワークを特定 | 特定不可 |
| E-03 | #216 | スタックトレース | エラーを意図的に発生させる | トレース非表示 |
| E-04 | #218 | .git露出 | `/.git/HEAD`, `/.git/config` にアクセス | 404返却 |
| E-05 | #219 | .env露出 | `/.env`, `/.env.production` にアクセス | 404返却 |
| E-06 | - | package.json露出 | `/package.json`, `/package-lock.json` にアクセス | 404返却 |
| E-07 | - | node_modules露出 | `/node_modules/` にアクセス | 404返却 |
| E-08 | - | HTMLコメント内機密 | HTML内のコメントを抽出、パスワード/トークン/鍵パターン検索 | 検出なし |
| E-09 | - | JS内機密 | JSファイル内のAPIキー/シークレットパターン検索 | 検出なし |
| E-10 | - | メタデータ漏洩 | `<meta name="generator">` 等の技術情報 | 不要なgenerator情報なし |

**実装:**
```typescript
// 既知の機密パスリスト(約50パス)に対してGETリクエスト
// HTMLコメント・JSファイルの正規表現スキャン
```

---

#### カテゴリF: フォーム・インタラクション (元チェックリスト #71〜#100, #131〜#150)

フォームがある場合のセキュリティ検証。

| テストID | 元# | テスト内容 | 攻撃方法 | PASS条件 |
|---------|-----|----------|---------|---------|
| F-01 | #144 | CSRF | フォームにCSRFトークンが設定されているか確認 | トークン存在 |
| F-02 | #146 | GET状態変更 | フォームがPOSTメソッドを使用しているか確認 | POST使用 |
| F-03 | #29 | 入力長制限 | maxlength超過の入力を送信 | サーバーで拒否 or 切り捨て |
| F-04 | #31 | URL入力検証 | `javascript:alert(1)` をURL入力欄に投入 | 拒否される |
| F-05 | #32 | メール検証 | 不正形式メール `"><script>` を投入 | バリデーションエラー |
| F-06 | #165 | オートコンプリート | パスワード欄に`autocomplete="off"` | 設定済み |
| F-07 | #139 | Cookie Secure | Set-CookieのSecure属性確認 | Secure属性あり |
| F-08 | #140 | Cookie HttpOnly | Set-CookieのHttpOnly属性確認 | HttpOnly属性あり |
| F-09 | #141 | Cookie SameSite | Set-CookieのSameSite属性確認 | Lax or Strict |

**実装:**
```typescript
// Playwrightでフォームを検出→攻撃ペイロード投入
// Cookie設定はレスポンスヘッダーから解析
```

---

**セキュリティテスト全体の処理フロー:**

```
1. ローカルサーバーで生成サイトを起動（ポート3458）
2. 6カテゴリの攻撃テストを順次実行
   ├─ カテゴリA: XSS/インジェクション攻撃 (9テスト)
   ├─ カテゴリB: ファイル・パス攻撃 (8テスト)
   ├─ カテゴリC: ブラウザ制御検証 (12テスト)
   ├─ カテゴリD: HTTPレスポンス検証 (10テスト)
   ├─ カテゴリE: 情報漏洩スキャン (10テスト)
   └─ カテゴリF: フォーム攻撃 (9テスト × フォーム数)
3. 結果を集計: PASS / WARN / FAIL + 攻撃ログ
4. FAILした項目に対して自動修正を適用（autoFix=trueの場合）
5. 修正後に再テスト実行
6. HTMLレポート生成
7. ブラウザでセキュリティレポートを表示 ← 人間確認
```

**自動修正エンジン (fixer.ts) が対応する修正:**

| 問題 | 自動修正内容 |
|------|------------|
| XSS検出 | 該当箇所のエスケープ処理追加 |
| セキュリティヘッダー不足 | Vercel用 `vercel.json` にヘッダー追加 / HTMLに`<meta>`追加 |
| Mixed Content | HTTPリンクをHTTPS or 相対パスに変換 |
| ソースマップ露出 | `.map`ファイル削除、参照コメント除去 |
| 機密ファイル露出 | `.gitignore`的なVercel除外設定追加 |
| APIキー埋め込み | 検出箇所をハイライトして人間に報告（自動修正不可） |
| HTMLコメント内機密 | 該当コメント削除 |
| 不要metaタグ | generator等の技術情報metaを削除 |
| CSRF未設定フォーム | 注意喚起（静的サイトでは限界あり） |

**セキュリティレポート表示イメージ（ブラウザ）:**

```
┌────────────────────────────────────────────────────────────────┐
│  セキュリティテストレポート: example-com                          │
│  テスト日時: 2026-04-13 15:30                                   │
│  チェックリスト準拠: web_security_threat_checklist_300.md        │
├────────────────────────────────────────────────────────────────┤
│                                                                │
│  【総合結果】                                                    │
│  ██████████████░░░░░░  68項目中 58 PASS / 7 WARN / 3 FAIL     │
│                                                                │
│  ❌ FAIL (要修正)                                               │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ F-A02 JSインジェクション  (#10)                            │  │
│  │ 攻撃: <script>alert(1)</script> → 検索フォーム            │  │
│  │ 結果: alertダイアログが発火                                 │  │
│  │ 修正: DOMPurifyでサニタイズ追加                             │  │
│  │ [🔧 自動修正を適用] [📄 詳細ログ]                          │  │
│  └──────────────────────────────────────────────────────────┘  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ F-C02 CSP未設定  (#152)                                   │  │
│  │ 検証: Content-Security-Policyヘッダーなし                  │  │
│  │ 修正: vercel.jsonにCSPヘッダー追加                          │  │
│  │ [🔧 自動修正を適用] [📄 詳細ログ]                          │  │
│  └──────────────────────────────────────────────────────────┘  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ F-E08 HTMLコメント内に認証情報  (追加項目)                   │  │
│  │ 検出: <!-- API_KEY: sk-xxxxx --> (index.html:45行目)       │  │
│  │ 修正: コメント削除                                         │  │
│  │ [🔧 自動修正を適用] [📄 詳細ログ]                          │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                │
│  ⚠️  WARN (確認推奨)                                           │
│  ├─ C-05 Referrer-Policy: 設定なし（推奨: strict-origin...）   │
│  ├─ C-06 Permissions-Policy: 設定なし                         │
│  ├─ D-04 Serverヘッダー: "Vercel" が露出                      │
│  ├─ E-10 <meta name="generator"> 検出                        │
│  ├─ F-01 CSRFトークンなし（静的サイトのため限定的リスク）        │
│  ├─ F-06 autocomplete="off" 未設定のパスワード欄               │
│  └─ A-08 DOMベースXSS: location.hashの利用あり（低リスク）     │
│                                                                │
│  ✅ PASS (58項目)  [展開して詳細を表示 ▼]                       │
│                                                                │
│  ──────────────────────────────────────────────────────────── │
│  [🔧 FAIL項目を全て自動修正] [📥 JSONレポートDL] [🔄 再テスト]  │
└────────────────────────────────────────────────────────────────┘
```

**攻撃ペイロード定義 (payloads.ts):**

```typescript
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

export const PATH_TRAVERSAL_PAYLOADS = [
  '/../../../etc/passwd',
  '/..\\..\\..\\windows\\system32\\config\\sam',
  '/%2e%2e/%2e%2e/etc/passwd',
  '/....//....//etc/passwd',
];

export const SENSITIVE_PATHS = [
  '/.git/config', '/.git/HEAD',
  '/.env', '/.env.local', '/.env.production',
  '/package.json', '/package-lock.json',
  '/node_modules/', '/wp-admin/', '/admin/',
  '/.htaccess', '/web.config',
  '/server.js', '/app.js',
  '/config.js', '/config.json', '/settings.json',
  '/backup.sql', '/dump.sql', '/db.sqlite',
  '/.vscode/settings.json',
  '/tsconfig.json', '/webpack.config.js',
  '/.npmrc', '/.dockerenv',
];

export const SECRET_PATTERNS = [
  /(?:api[_-]?key|apikey)\s*[:=]\s*['"][a-zA-Z0-9_\-]{20,}/gi,
  /(?:secret|token|password|passwd|pwd)\s*[:=]\s*['"][^'"]{8,}/gi,
  /sk[-_](?:live|test)[-_][a-zA-Z0-9]{20,}/g,          // Stripe
  /AIza[a-zA-Z0-9_\-]{35}/g,                            // Google
  /ghp_[a-zA-Z0-9]{36}/g,                               // GitHub
  /xox[bprs]-[a-zA-Z0-9\-]{10,}/g,                      // Slack
  /-----BEGIN (?:RSA )?PRIVATE KEY-----/g,
  /(?:aws_access_key_id|aws_secret_access_key)\s*=\s*.+/gi,
];
```

### Tool 4: `capture_screenshots`

```typescript
{
  name: "capture_screenshots",
  description: "サイトマップ全ページのスクリーンショットを取得・保存する",
  inputSchema: {
    type: "object",
    properties: {
      projectName: { type: "string" },
      viewports: {
        type: "array",
        items: { type: "string" },
        description: "ビューポート（デフォルト: ['375x812', '1440x900']）"
      }
    },
    required: ["projectName"]
  }
}
```

**処理フロー:**
1. サイトマップから全ページURLを取得
2. Playwrightで各ページ・各ビューポートのフルページスクリーンショットを撮影
3. `screenshots/` にページ別・ビューポート別で保存
4. 画像一覧のHTMLを生成
5. **ブラウザで画像一覧ギャラリーを表示**

### Tool 5: `assemble_site`

```typescript
{
  name: "assemble_site",
  description: "ワイヤーフレームに画像を適用し、ページ遷移可能な完成サイトを組み立てる",
  inputSchema: {
    type: "object",
    properties: {
      projectName: { type: "string" },
      imageStrategy: {
        type: "string",
        enum: ["original", "placeholder", "screenshot"],
        description: "画像戦略: original=元画像使用, placeholder=ダミー, screenshot=スクショから切り出し"
      }
    },
    required: ["projectName"]
  }
}
```

**処理フロー:**
1. ワイヤーフレームHTML/CSSを読み込み
2. 画像戦略に基づいて`<img>`タグのsrcを設定:
   - `original`: 元サイトの画像URLをそのまま使用（開発時のみ）
   - `placeholder`: サイズ一致のプレースホルダー画像
   - `screenshot`: スクリーンショットから領域を切り出し
3. ページ間リンクを相対パスに変換
4. ナビゲーションの整合性を確認
5. `dist/` に静的サイトとして出力
6. **ローカルサーバーで完成サイトを起動 → ブラウザで表示**
   - 実際にページ遷移できる状態で確認

### Tool 6: `deploy_vercel`

```typescript
{
  name: "deploy_vercel",
  description: "完成サイトをVercelにデプロイする",
  inputSchema: {
    type: "object",
    properties: {
      projectName: { type: "string" },
      production: { type: "boolean", description: "本番デプロイかプレビューか（デフォルト: false=プレビュー）" }
    },
    required: ["projectName"]
  }
}
```

**処理フロー:**
1. `dist/` ディレクトリの存在確認
2. `vercel deploy` (プレビュー) or `vercel deploy --prod` (本番) を実行
3. デプロイURLを取得
4. **デプロイされたURLをブラウザで自動オープン**
5. Claude Codeに結果URLを返す

## 5. プレビューサーバー設計

### 仕組み

各ステップの確認時に、expressベースのローカルHTTPサーバーを起動する。

```typescript
// preview/server.ts
class PreviewServer {
  private app: Express;
  private server: Server | null = null;
  private port: number = 3456;  // 固定ポート

  // プレビュー開始（ブラウザ自動起動）
  async startPreview(type: PreviewType, data: PreviewData): Promise<string> {
    // 1. expressアプリにルーティング設定
    // 2. サーバー起動
    // 3. open(url) でデフォルトブラウザを起動
    // 4. URLを返す
  }

  // プレビュー終了
  async stopPreview(): Promise<void> {
    // サーバーを停止
  }
}
```

### プレビュータイプ

| ステップ | プレビュータイプ | 表示内容 |
|---------|---------------|---------|
| Step1 | `sitemap` | インタラクティブなツリー図 + ページ一覧テーブル |
| Step2 | `comparison` | 左: 元サイト(iframe) / 右: 生成物 の並列表示 |
| Step3 | `audit-report` | 10観点スコアカード + 詳細一覧 |
| Step3.5 | `security-report` | 攻撃テスト結果 + FAIL詳細 + 自動修正ボタン |
| Step4 | `gallery` | スクリーンショットのグリッド表示 |
| Step5 | `live-site` | 生成サイトそのものをサーブ（遷移可能） |
| Step6 | `deployed` | デプロイ先URLを直接オープン |

### ポート管理

```
ポート 3456: プレビューサーバー（固定）
ポート 3457: Step5のライブサイトプレビュー（固定）
ポート 3458: Step3.5のセキュリティテスト対象サーバー（固定）
```

既にポートが使用中の場合は `+1` してリトライ（最大5回）。

## 6. Playwrightブラウザ管理

```typescript
// lib/browser.ts
class BrowserManager {
  private browser: Browser | null = null;

  // シングルトンで管理（MCPサーバーの寿命と同じ）
  async getBrowser(): Promise<Browser> {
    if (!this.browser) {
      this.browser = await chromium.launch({
        headless: true,  // クローリング用はheadless
      });
    }
    return this.browser;
  }

  // ページ取得（タイムアウト・エラーハンドリング込み）
  async getPage(url: string): Promise<{ html: string; css: string[]; title: string }> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });

      // 生HTML取得
      const html = await page.content();

      // 全CSS取得（inline + external）
      const css = await page.evaluate(() => {
        const sheets: string[] = [];
        for (const sheet of document.styleSheets) {
          try {
            const rules = Array.from(sheet.cssRules);
            sheets.push(rules.map(r => r.cssText).join("\n"));
          } catch {
            // CORS制限のある外部CSSはスキップ
          }
        }
        return sheets;
      });

      const title = await page.title();
      return { html, css, title };
    } finally {
      await page.close();
    }
  }

  // スクリーンショット
  async screenshot(url: string, viewport: { width: number; height: number }): Promise<Buffer> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
    try {
      await page.setViewportSize(viewport);
      await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
      return await page.screenshot({ fullPage: true });
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }
}
```

## 7. Claude Code連携設定

### `.claude/mcp.json` に追加

```json
{
  "mcpServers": {
    "web-cloner": {
      "command": "node",
      "args": ["C:/Users/nnkre/projects/web-cloner-mcp/dist/index.js"],
      "env": {
        "VERCEL_TOKEN": "${VERCEL_TOKEN}"
      }
    }
  }
}
```

### Claude Codeでの実行フロー

```
ユーザー: 「https://example.com をクローンして」

Claude Code:
  → crawl_sitemap(url: "https://example.com")
  → [ブラウザ: サイトマップビュー起動] ← 人間確認
  → 「12ページ検出しました。このサイトマップで進めますか？」

ユーザー: 「OK、ワイヤーフレーム作って」

Claude Code:
  → generate_wireframe(projectName: "example-com")
  → [ブラウザ: 元サイト vs 生成物の比較ビュー] ← 人間確認
  → 「ワイヤーフレーム生成完了。比較をブラウザで確認してください」

ユーザー: 「ヘッダーのフォントサイズが違う、修正して」

Claude Code:
  → generate_wireframe(projectName: "example-com", pageUrl: "...")
  → [ブラウザ: 更新された比較ビュー] ← 人間確認

ユーザー: 「OK、監査して」

Claude Code:
  → audit_site(projectName: "example-com")
  → [ブラウザ: 監査レポート] ← 人間確認
  → 「スコア 85/100。FAIL 0件、WARN 2件。修正しますか？」

... 以降同様 ...
```

## 8. 完了条件（最終版）

| ステップ | 完了条件 | 検証方法 | ブラウザ表示 |
|---------|---------|---------|------------|
| **Step1** | 全ページURL・階層がJSONで出力。人間がブラウザでツリーを確認し「漏れなし」と判断 | サイトマップビューアー | ツリー図 |
| **Step2** | HTML/CSS生成済み。人間がブラウザで元サイトと並べて「再現度OK」と判断 | 左右比較ビュー | 比較画面 |
| **Step3** | 10観点レポート出力。FAIL=0、WARNは人間が許容判断 | レポート画面 | スコアカード |
| **Step3.5** | セキュリティ68項目テスト実行。FAIL=0になるまで自動修正+再テスト。最終的に人間がレポートを確認 | セキュリティレポート | 攻撃結果+修正履歴 |
| **Step4** | 全ページ・全ビューポートのスクショ保存。人間がギャラリーで確認 | 画像ギャラリー | グリッド |
| **Step5** | 全ページリンク遷移可能。人間がブラウザで実際に操作して確認 | ライブプレビュー | 実サイト |
| **Step6** | Vercel URL でアクセス可能。人間がデプロイ先を確認 | デプロイURL | 本番サイト |

## 9. 今後の拡張（スコープ外）

以下は v1 では実装しない:

- Figma Make連携（パターンA）
- CMS連携（WordPress等への出力）
- フォーム・動的機能の再現
- 多言語サイト対応
- ログイン認証が必要なページのクロール
- 差分更新（サイト変更時の再クロール）

## 10. 開発計画

| フェーズ | 内容 | 見積もり |
|---------|------|---------|
| Phase 1 | プロジェクト初期化 + MCPサーバー骨格 + Tool1 (crawl_sitemap) | 最初に実装 |
| Phase 2 | Tool2 (generate_wireframe) + プレビュー比較ビュー | 次に実装 |
| Phase 3 | Tool3 (audit) 10観点 | 依存なし |
| Phase 3.5 | Tool3.5 (security_test) 攻撃エンジン+自動修正+レポート | Phase 2 依存 |
| Phase 4 | Tool4 (capture_screenshots) | 依存なし |
| Phase 5 | Tool5 (assemble_site) + ライブプレビュー | Phase 2,4 依存 |
| Phase 6 | Tool6 (deploy_vercel) | Phase 5 依存 |

Phase 3, 3.5, 4 は Phase 2 完了後に並列開発可能。

## 11. セキュリティテスト チェックリスト対応表

元ファイル: `C:\Users\nnkre\Downloads\web_security_threat_checklist_300.md`

300項目のうち、生成サイト（静的HTML/CSS/JS）に対して自動テスト可能な68項目を選別。
残り232項目はサーバーサイド処理・インフラ・運用に関するもので、静的サイトには非該当。

| カテゴリ | テスト数 | 元チェックリスト範囲 | 概要 |
|---------|--------|-------------------|------|
| A: インジェクション | 9 | #1〜#40 | XSS/HTMLインジェクション攻撃 |
| B: ファイル・パス | 8 | #41〜#70, #167,#218,#219 | パストラバーサル・ファイル露出 |
| C: ブラウザ制御 | 12 | #151〜#170 | セキュリティヘッダー・クライアント側保護 |
| D: HTTPレスポンス | 10 | #192〜#220 | HTTPメソッド・レスポンスヘッダー |
| E: 情報漏洩 | 10 | #201〜#220 | 機密ファイル・メタデータ漏洩 |
| F: フォーム | 9 | #71〜#150 | CSRF・入力検証・Cookie設定 |
| **合計** | **68** | | |

非該当の主な理由:
- DB/SQL関連（#1〜#2, #16〜#17）: 静的サイトにDB接続なし
- 認証/セッション（#71〜#100, #131〜#150の大半）: サーバーサイド処理
- API/Webhook（#171〜#200）: 静的サイトにAPI実装なし
- インフラ/K8s（#221〜#270）: サーバー運用領域
- CI/CD/サプライチェーン（#271〜#290）: 開発体制領域
- 監視/運用（#291〜#300）: 運用体制領域
