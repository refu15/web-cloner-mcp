import path from "path";
import fs from "fs/promises";
import express from "express";
import type { Server } from "http";
import { runSecurityAttacks, type AttackResult } from "../lib/security/attacker";
import { autoFix, type FixResult } from "../lib/security/fixer";
import type { SecurityCategory } from "../lib/security/checklist";
import { previewServer } from "../lib/preview";
import { CONFIG } from "../config";

export interface SecurityTestResult {
  projectName: string;
  timestamp: string;
  results: AttackResult[];
  fixes: FixResult[];
  retestResults?: AttackResult[];
  summary: {
    total: number;
    pass: number;
    warn: number;
    fail: number;
    fixed: number;
  };
  previewUrl: string;
}

/**
 * セキュリティ攻撃テストを実行する
 * 1. ローカルサーバーで生成サイトを起動
 * 2. 6カテゴリの攻撃テストを実行
 * 3. autoFix=true の場合はFAIL項目を自動修正 → 再テスト
 * 4. HTMLレポートをブラウザで表示
 */
export async function securityTest(params: {
  projectName: string;
  categories?: string[];
  autoFix?: boolean;
  pageUrl?: string;
}): Promise<SecurityTestResult> {
  const { projectName } = params;
  const doAutoFix = params.autoFix ?? false;
  const categories = (params.categories || [
    "injection", "file", "client", "header", "info-leak", "form",
  ]) as SecurityCategory[];

  const projectDir = path.join(CONFIG.outputDir, projectName);
  const wireframeDir = path.join(projectDir, "wireframes");
  const securityDir = path.join(projectDir, "security-reports");
  await fs.mkdir(securityDir, { recursive: true });

  // distがなければwireframeをdistとして使う
  let distDir = path.join(projectDir, "dist");
  try {
    await fs.access(distDir);
  } catch {
    distDir = wireframeDir;
  }

  // 1. ローカルサーバー起動
  const { server, port } = await startTestServer(distDir);
  const baseUrl = `http://localhost:${port}`;

  try {
    // 2. 攻撃テスト実行
    const results = await runSecurityAttacks(baseUrl, distDir, categories);

    // 3. 自動修正
    let fixes: FixResult[] = [];
    let retestResults: AttackResult[] | undefined;

    if (doAutoFix) {
      fixes = await autoFix(results, distDir, projectName);

      // 修正後に再テスト
      if (fixes.some((f) => f.fixed)) {
        retestResults = await runSecurityAttacks(baseUrl, distDir, categories);
      }
    }

    const finalResults = retestResults || results;
    const pass = finalResults.filter((r) => r.status === "PASS").length;
    const warn = finalResults.filter((r) => r.status === "WARN").length;
    const fail = finalResults.filter((r) => r.status === "FAIL").length;

    const summary = {
      total: finalResults.length,
      pass,
      warn,
      fail,
      fixed: fixes.filter((f) => f.fixed).length,
    };

    // レポートJSON保存
    const reportData = {
      projectName,
      timestamp: new Date().toISOString(),
      results: finalResults,
      fixes,
      retestResults,
      summary,
    };
    await fs.writeFile(
      path.join(securityDir, "security-report.json"),
      JSON.stringify(reportData, null, 2),
      "utf-8"
    );

    // 4. ブラウザでレポート表示
    const previewUrl = await previewServer.startPreview(
      "security-report",
      {
        projectName,
        results: finalResults,
        fixes,
        summary,
        firstRunResults: retestResults ? results : undefined,
      },
      securityDir
    );

    return { ...reportData, previewUrl };
  } finally {
    // テストサーバー停止
    server.close();
  }
}

/**
 * テスト対象のローカルサーバーを起動
 */
async function startTestServer(
  distDir: string
): Promise<{ server: Server; port: number }> {
  const app = express();
  app.use(express.static(distDir));

  const port = CONFIG.preview.securityTestPort;

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      resolve({ server, port });
    });
    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        // ポートが使われている場合は+1で再試行
        const server2 = app.listen(port + 1, () => {
          resolve({ server: server2, port: port + 1 });
        });
        server2.on("error", reject);
      } else {
        reject(err);
      }
    });
  });
}
