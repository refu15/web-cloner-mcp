import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { crawlSitemap } from "./tools/crawl-sitemap";
import { generateWireframe } from "./tools/generate-wireframe";
import { auditSite } from "./tools/audit";
import { securityTest } from "./tools/security-test";
import { captureScreenshots } from "./tools/capture-screenshots";
import { assembleSite, closeLiveSite } from "./tools/assemble-site";
import { deployVercel } from "./tools/deploy-vercel";
import { designReview, closeReviewServer } from "./tools/design-review";
import { browserManager } from "./lib/browser";
import { previewServer } from "./lib/preview";

const server = new McpServer({
  name: "web-cloner",
  version: "1.0.0",
});

// --- Tool 1: crawl_sitemap ---
server.tool(
  "crawl_sitemap",
  "対象URLからサイト全体のページ構造をクロールし、サイトマップを生成する。ブラウザでサイトマップビューが自動で開きます。",
  {
    url: z.string().url().describe("対象サイトのトップページURL"),
    maxDepth: z
      .number()
      .optional()
      .describe("クロール深度（デフォルト: 5）"),
    maxPages: z
      .number()
      .optional()
      .describe("最大ページ数（デフォルト: 100）"),
  },
  async ({ url, maxDepth, maxPages }) => {
    try {
      const { result, previewUrl } = await crawlSitemap({
        url,
        maxDepth,
        maxPages,
      });

      return {
        content: [
          {
            type: "text" as const,
            text: [
              `サイトマップ生成完了`,
              `プロジェクト名: ${result.projectName}`,
              `ベースURL: ${result.baseUrl}`,
              `検出ページ数: ${result.totalPages}`,
              `プレビュー: ${previewUrl}`,
              ``,
              `ページ一覧:`,
              ...result.pages.map(
                (p) => `  [${p.type}] ${p.title} - ${p.url} (深度: ${p.depth})`
              ),
              ``,
              `ブラウザでサイトマップを確認してください。`,
              `問題なければ次のステップ (generate_wireframe) に進めます。`,
            ].join("\n"),
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text" as const,
            text: `エラー: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// --- Tool 2: generate_wireframe ---
server.tool(
  "generate_wireframe",
  "サイトマップの各ページからHTML/CSSワイヤーフレームを生成する。ブラウザで元サイトとの比較ビューが自動で開きます。",
  {
    projectName: z.string().describe("プロジェクト名"),
    pageUrl: z
      .string()
      .optional()
      .describe("対象ページURL（省略時は全ページ）"),
  },
  async ({ projectName, pageUrl }) => {
    try {
      const result = await generateWireframe({ projectName, pageUrl });

      return {
        content: [
          {
            type: "text" as const,
            text: [
              `ワイヤーフレーム生成完了`,
              `プロジェクト名: ${result.projectName}`,
              `生成ページ数: ${result.totalPages}`,
              `プレビュー（比較ビュー）: ${result.previewUrl}`,
              ``,
              `生成ページ一覧:`,
              ...result.pages.map(
                (p) =>
                  `  ${p.title || p.url} → ${p.outputFile} (画像: ${p.imageCount}, フォント: ${p.fontCount})`
              ),
              ``,
              `ブラウザで元サイトとの比較を確認してください。`,
              `左側: 元サイト / 右側: 生成ワイヤーフレーム`,
              `問題なければ次のステップ (audit_site) に進めます。`,
              `修正が必要な場合は、具体的な箇所を指示してください。`,
            ].join("\n"),
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text" as const,
            text: `エラー: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// --- Tool 2.5: design_review ---
server.tool(
  "design_review",
  "生成ワイヤーフレームのデザインレビュー画面をブラウザで開く。元サイトとの左右比較+デザインチェックリスト（レイアウト/カラー/フォント/余白/画像/ナビ等12項目）+ページ単位の承認・差し戻し・コメント。SP/Tablet/PC切替可能。",
  {
    projectName: z.string().describe("プロジェクト名"),
    pageUrl: z.string().optional().describe("特定ページのみレビュー（省略時は全ページ）"),
  },
  async ({ projectName, pageUrl }) => {
    try {
      const result = await designReview({ projectName, pageUrl });

      const approved = result.pages.filter((p) => p.status === "approved").length;
      const revision = result.pages.filter((p) => p.status === "revision").length;
      const pending = result.pages.filter((p) => p.status === "pending").length;

      const lines = [
        `デザインレビュー画面を起動しました`,
        `プロジェクト名: ${result.projectName}`,
        `対象ページ数: ${result.pages.length}`,
        `現在の状況: 承認 ${approved} / 差し戻し ${revision} / 未確認 ${pending}`,
        `レビューURL: ${result.previewUrl}`,
        ``,
        `ブラウザで以下の操作ができます:`,
        `  - 元サイトとワイヤーフレームの左右比較`,
        `  - SP/Tablet/PC表示の切り替え`,
        `  - 12項目のデザインチェックリスト`,
        `  - ページ単位の承認・差し戻し（コメント付き）`,
        ``,
      ];

      if (revision > 0) {
        lines.push(`差し戻しされたページ:`);
        for (const p of result.pages.filter((p) => p.status === "revision")) {
          lines.push(`  ${p.title || p.url}`);
          for (const c of p.comments) lines.push(`    → ${c}`);
        }
        lines.push(``);
        lines.push(`差し戻しコメントを元にワイヤーフレームを修正してください。`);
        lines.push(`修正後、再度 design_review を実行してレビューを続行できます。`);
      } else if (pending > 0) {
        lines.push(`ブラウザでレビューを進めてください。`);
        lines.push(`全ページ承認後、次のステップ (audit_site) に進めます。`);
      } else {
        lines.push(`全ページ承認済みです。次のステップ (audit_site) に進めます。`);
      }

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    } catch (err) {
      return {
        content: [
          { type: "text" as const, text: `エラー: ${(err as Error).message}` },
        ],
        isError: true,
      };
    }
  }
);

// --- Tool 3: audit_site ---
server.tool(
  "audit_site",
  "生成物を10の観点（レイアウト/レスポンシブ/カラー・フォント/ナビゲーション/画像/SEO/パフォーマンス/アクセシビリティ/コード品質/セキュリティ）から監査し、レポートをブラウザに表示する。",
  {
    projectName: z.string().describe("プロジェクト名"),
    pageUrl: z.string().optional().describe("対象ページ（省略時は全ページ）"),
  },
  async ({ projectName, pageUrl }) => {
    try {
      const result = await auditSite({ projectName, pageUrl });

      const lines = [
        `監査完了`,
        `プロジェクト名: ${result.projectName}`,
        `総合スコア: ${result.totalScore}/100`,
        `プレビュー: ${result.previewUrl}`,
        ``,
      ];

      for (const page of result.pages) {
        lines.push(`--- ${page.pageUrl} (スコア: ${page.score}/100) ---`);
        lines.push(`  PASS: ${page.summary.pass} / WARN: ${page.summary.warn} / FAIL: ${page.summary.fail}`);
        const fails = page.results.filter((r) => r.status === "FAIL");
        const warns = page.results.filter((r) => r.status === "WARN");
        if (fails.length > 0) {
          lines.push(`  FAIL:`);
          for (const f of fails) lines.push(`    [${f.id}] ${f.name}: ${f.detail}`);
        }
        if (warns.length > 0) {
          lines.push(`  WARN:`);
          for (const w of warns) lines.push(`    [${w.id}] ${w.name}: ${w.detail}`);
        }
        lines.push(``);
      }

      lines.push(`ブラウザで監査レポートを確認してください。`);
      lines.push(`FAILがある場合は修正が必要です。`);
      lines.push(`問題なければ次のステップ (security_test または capture_screenshots) に進めます。`);

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    } catch (err) {
      return {
        content: [
          { type: "text" as const, text: `エラー: ${(err as Error).message}` },
        ],
        isError: true,
      };
    }
  }
);

// --- Tool 3.5: security_test ---
server.tool(
  "security_test",
  "生成サイトに対して6カテゴリのセキュリティ攻撃テストを実行する。XSS/インジェクション、ファイル露出、セキュリティヘッダー、HTTP設定、情報漏洩、フォーム脆弱性をチェック。autoFix=trueでFAIL項目を自動修正し再テスト。",
  {
    projectName: z.string().describe("プロジェクト名"),
    categories: z
      .array(z.string())
      .optional()
      .describe(
        "テストカテゴリ: injection, file, client, header, info-leak, form"
      ),
    autoFix: z
      .boolean()
      .optional()
      .describe("FAILした項目を自動修正するか（デフォルト: false）"),
    pageUrl: z
      .string()
      .optional()
      .describe("対象ページ（省略時は全ページ）"),
  },
  async ({ projectName, categories, autoFix, pageUrl }) => {
    try {
      const result = await securityTest({
        projectName,
        categories,
        autoFix,
        pageUrl,
      });

      const lines = [
        `セキュリティテスト完了`,
        `プロジェクト名: ${result.projectName}`,
        `テスト項目数: ${result.summary.total}`,
        `PASS: ${result.summary.pass} / WARN: ${result.summary.warn} / FAIL: ${result.summary.fail}`,
        `自動修正: ${result.summary.fixed}件`,
        `プレビュー: ${result.previewUrl}`,
        ``,
      ];

      // FAIL項目を表示
      const fails = result.results.filter((r) => r.status === "FAIL");
      if (fails.length > 0) {
        lines.push(`--- FAIL (要修正) ---`);
        for (const f of fails) {
          lines.push(`  [${f.id}] ${f.name}: ${f.detail}`);
          if (f.fixSuggestion) lines.push(`    → 修正案: ${f.fixSuggestion}`);
        }
        lines.push(``);
      }

      // WARN項目を表示
      const warns = result.results.filter((r) => r.status === "WARN");
      if (warns.length > 0) {
        lines.push(`--- WARN (確認推奨) ---`);
        for (const w of warns.slice(0, 10)) {
          lines.push(`  [${w.id}] ${w.name}: ${w.detail}`);
        }
        if (warns.length > 10) lines.push(`  ...他 ${warns.length - 10}件`);
        lines.push(``);
      }

      // 修正結果
      if (result.fixes.length > 0) {
        lines.push(`--- 自動修正結果 ---`);
        for (const fix of result.fixes) {
          lines.push(
            `  [${fix.id}] ${fix.fixed ? "修正済み" : "修正なし"}: ${fix.description}`
          );
        }
        lines.push(``);
      }

      lines.push(`ブラウザでセキュリティレポートを確認してください。`);
      if (fails.length > 0 && !autoFix) {
        lines.push(`autoFix=trueで再実行すると自動修正を試みます。`);
      }
      lines.push(
        `問題なければ次のステップ (capture_screenshots) に進めます。`
      );

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text" as const,
            text: `エラー: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// --- Tool 4: capture_screenshots ---
server.tool(
  "capture_screenshots",
  "サイトマップ全ページのスクリーンショットをSP/Tablet/PCの3ビューポートで撮影し、ブラウザでギャラリー表示する。",
  {
    projectName: z.string().describe("プロジェクト名"),
    viewports: z
      .array(z.string())
      .optional()
      .describe("ビューポート（デフォルト: ['375x812', '768x1024', '1440x900']）"),
  },
  async ({ projectName, viewports }) => {
    try {
      const result = await captureScreenshots({ projectName, viewports });

      const errors = result.images.filter((i) => i.path === "");
      const success = result.images.filter((i) => i.path !== "");

      const lines = [
        `スクリーンショット撮影完了`,
        `プロジェクト名: ${result.projectName}`,
        `撮影成功: ${success.length}枚`,
        ...(errors.length > 0 ? [`撮影失敗: ${errors.length}枚`] : []),
        `プレビュー: ${result.previewUrl}`,
        ``,
        `撮影一覧:`,
        ...success.map(
          (i) =>
            `  ${i.page} [${i.viewport}] → ${i.path} (${(i.fileSize / 1024).toFixed(0)} KB)`
        ),
      ];

      if (errors.length > 0) {
        lines.push(``, `エラー:`);
        for (const e of errors) {
          lines.push(`  ${e.page}`);
        }
      }

      lines.push(``, `ブラウザでスクリーンショットギャラリーを確認してください。`);
      lines.push(`問題なければ次のステップ (assemble_site) に進めます。`);

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
      };
    } catch (err) {
      return {
        content: [
          { type: "text" as const, text: `エラー: ${(err as Error).message}` },
        ],
        isError: true,
      };
    }
  }
);

// --- Tool 5: assemble_site ---
server.tool(
  "assemble_site",
  "ワイヤーフレームに画像を適用し、ページ遷移可能な完成サイトをdist/に組み立てる。ブラウザでライブプレビューが自動起動し実際にページ遷移できる。",
  {
    projectName: z.string().describe("プロジェクト名"),
    imageStrategy: z
      .enum(["original", "placeholder", "screenshot"])
      .optional()
      .describe("画像戦略: original=元画像URL参照, placeholder=SVGダミー, screenshot=スクショ+フォールバック"),
  },
  async ({ projectName, imageStrategy }) => {
    try {
      const result = await assembleSite({ projectName, imageStrategy });

      return {
        content: [
          {
            type: "text" as const,
            text: [
              `サイト組み立て完了`,
              `プロジェクト名: ${result.projectName}`,
              `ページ数: ${result.totalPages}`,
              `画像戦略: ${result.imageStrategy}`,
              `リンク修正: ${result.linksFixed}箇所`,
              `画像処理: ${result.imagesProcessed}枚`,
              `ライブプレビュー: ${result.previewUrl}`,
              ``,
              `ブラウザでサイトが開いています。`,
              `実際にページ遷移して動作を確認してください。`,
              `問題なければ次のステップ (deploy_vercel) に進めます。`,
            ].join("\n"),
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          { type: "text" as const, text: `エラー: ${(err as Error).message}` },
        ],
        isError: true,
      };
    }
  }
);

// --- Tool 6: deploy_vercel ---
server.tool(
  "deploy_vercel",
  "完成サイト(dist/)をVercelにデプロイする。デプロイ後、本番URLがブラウザで自動で開く。production=falseでプレビューデプロイ、trueで本番デプロイ。",
  {
    projectName: z.string().describe("プロジェクト名"),
    production: z
      .boolean()
      .optional()
      .describe("本番デプロイか（デフォルト: false=プレビュー）"),
  },
  async ({ projectName, production }) => {
    try {
      const result = await deployVercel({ projectName, production });

      return {
        content: [
          {
            type: "text" as const,
            text: [
              `Vercelデプロイ完了`,
              `プロジェクト名: ${result.projectName}`,
              `デプロイURL: ${result.url}`,
              `種別: ${result.production ? "本番" : "プレビュー"}`,
              `時刻: ${result.timestamp}`,
              ``,
              `ブラウザでデプロイ先を確認してください。`,
              ...(result.production
                ? [`本番デプロイが完了しました。`]
                : [
                    `プレビューデプロイです。本番に昇格するには production=true で再実行してください。`,
                  ]),
            ].join("\n"),
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          { type: "text" as const, text: `エラー: ${(err as Error).message}` },
        ],
        isError: true,
      };
    }
  }
);

// --- Cleanup on exit ---
process.on("SIGINT", async () => {
  closeLiveSite();
  closeReviewServer();
  await previewServer.stopPreview();
  await browserManager.close();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  closeLiveSite();
  closeReviewServer();
  await previewServer.stopPreview();
  await browserManager.close();
  process.exit(0);
});

// --- Start ---
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Failed to start MCP server:", err);
  process.exit(1);
});
