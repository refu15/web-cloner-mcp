# web-cloner-mcp

WEB制作自動化 MCP Server for Claude Code

URLを入力するだけで、サイト構造の解析からワイヤーフレーム生成、品質監査、セキュリティテスト、Vercelデプロイまでを一気通貫で自動化します。

## Features

| Tool | Description |
|------|-------------|
| `crawl_sitemap` | 対象URLからサイト全体のページ構造をクロールし、サイトマップを生成 |
| `generate_wireframe` | 各ページからHTML/CSSワイヤーフレームを生成（元サイトとの比較ビュー付き） |
| `design_review` | デザインレビュー画面（12項目チェックリスト、SP/Tablet/PC切替、承認/差し戻し） |
| `audit_site` | 10観点（レイアウト/SEO/パフォーマンス/アクセシビリティ等）からの品質監査 |
| `security_test` | 6カテゴリのセキュリティ攻撃テスト（XSS/インジェクション/ヘッダー等）+ 自動修正 |
| `capture_screenshots` | 全ページのSP/Tablet/PC 3ビューポートスクリーンショット撮影 |
| `assemble_site` | ワイヤーフレーム + 画像を統合し、ページ遷移可能な完成サイトを生成 |
| `deploy_vercel` | 完成サイトをVercelにデプロイ（プレビュー/本番） |

## Workflow

```
crawl_sitemap → generate_wireframe → design_review → audit_site → security_test → capture_screenshots → assemble_site → deploy_vercel
```

各ステップでブラウザプレビューが自動起動し、確認しながら進められます。

## Setup

### Prerequisites

- Node.js 18+
- [Playwright](https://playwright.dev/) browsers
- [Vercel CLI](https://vercel.com/docs/cli) (deploy機能を使う場合)

### Install

```bash
git clone https://github.com/refu15/web-cloner-mcp.git
cd web-cloner-mcp
npm install
npx playwright install chromium
npm run build
```

### Configure Claude Code

`.mcp.json` に以下を追加:

```json
{
  "mcpServers": {
    "web-cloner": {
      "command": "node",
      "args": ["/path/to/web-cloner-mcp/dist/index.js"]
    }
  }
}
```

### Environment Variables (Optional)

```bash
VERCEL_TOKEN=your_vercel_token  # Vercel CLIの認証トークン（未設定の場合はCLIのログイン認証を使用）
```

## Usage

Claude Code で以下のように使用:

```
サイト https://example.com をクローンして
```

MCP Serverが自動で各ツールを順番に実行し、ブラウザでプレビューしながら進行します。

## Tech Stack

- TypeScript
- [MCP SDK](https://github.com/modelcontextprotocol/sdk) (Model Context Protocol)
- [Playwright](https://playwright.dev/) (Browser automation)
- [Cheerio](https://cheerio.js.org/) (HTML parsing)
- [Express](https://expressjs.com/) (Preview server)
- [PostCSS](https://postcss.org/) (CSS processing)

## License

MIT
