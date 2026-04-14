import path from "path";
import fs from "fs/promises";
import { execFile } from "child_process";
import { promisify } from "util";
import { CONFIG } from "../config";

const execFileAsync = promisify(execFile);

export interface DeployResult {
  projectName: string;
  url: string;
  production: boolean;
  timestamp: string;
}

/**
 * dist/ を Vercel にデプロイする
 *
 * 前提: vercel CLI がグローバルインストール済み & ログイン済み
 */
export async function deployVercel(params: {
  projectName: string;
  production?: boolean;
}): Promise<DeployResult> {
  const { projectName } = params;
  const production = params.production ?? false;

  const projectDir = path.join(CONFIG.outputDir, projectName);
  const distDir = path.join(projectDir, "dist");

  // dist/ の存在確認
  try {
    const stat = await fs.stat(distDir);
    if (!stat.isDirectory()) {
      throw new Error(`${distDir} はディレクトリではありません`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        "dist/ ディレクトリがありません。先に assemble_site を実行してください。"
      );
    }
    throw err;
  }

  // dist内にファイルがあるか確認
  const files = await fs.readdir(distDir);
  if (files.length === 0) {
    throw new Error("dist/ が空です。先に assemble_site を実行してください。");
  }

  // vercel.json がなければ基本設定を生成
  const vercelJsonPath = path.join(distDir, "vercel.json");
  try {
    await fs.access(vercelJsonPath);
  } catch {
    // セキュリティテストで生成済みの場合はスキップ
    const vercelConfig = {
      cleanUrls: true,
      trailingSlash: false,
      headers: [
        {
          source: "/(.*)",
          headers: [
            { key: "X-Frame-Options", value: "DENY" },
            { key: "X-Content-Type-Options", value: "nosniff" },
            {
              key: "Referrer-Policy",
              value: "strict-origin-when-cross-origin",
            },
            {
              key: "Permissions-Policy",
              value: "camera=(), microphone=(), geolocation=()",
            },
          ],
        },
      ],
    };
    await fs.writeFile(
      vercelJsonPath,
      JSON.stringify(vercelConfig, null, 2),
      "utf-8"
    );
  }

  // vercel deploy 実行
  const args = ["deploy", "--yes"];
  if (production) {
    args.push("--prod");
  }

  let url: string;
  try {
    const { stdout, stderr } = await execFileAsync("vercel", args, {
      cwd: distDir,
      timeout: 120000,
      env: {
        ...process.env,
        // VERCEL_TOKEN が設定されていれば使用
        ...(process.env.VERCEL_TOKEN
          ? { VERCEL_TOKEN: process.env.VERCEL_TOKEN }
          : {}),
      },
    });

    // vercel deploy の出力からURLを抽出
    // 通常、最終行にデプロイURLが出力される
    const output = (stdout || "").trim();
    const lines = output.split("\n").filter((l) => l.trim());
    const urlLine = lines.find((l) =>
      l.trim().startsWith("https://")
    ) || lines[lines.length - 1] || "";

    url = urlLine.trim();

    // URLが取得できなかった場合
    if (!url.startsWith("https://")) {
      // stderrにURLがある場合もある
      const stderrLines = (stderr || "").split("\n");
      const stderrUrl = stderrLines.find((l) =>
        l.trim().startsWith("https://")
      );
      if (stderrUrl) {
        url = stderrUrl.trim();
      } else {
        throw new Error(
          `デプロイURLを取得できませんでした。\nstdout: ${output}\nstderr: ${stderr}`
        );
      }
    }
  } catch (err: any) {
    // vercel CLI が見つからない場合
    if (err.code === "ENOENT") {
      throw new Error(
        "vercel CLI が見つかりません。\n" +
          "インストール: npm i -g vercel\n" +
          "ログイン: vercel login"
      );
    }
    // タイムアウト
    if (err.killed) {
      throw new Error("デプロイがタイムアウトしました（120秒）");
    }
    // その他
    throw new Error(
      `デプロイに失敗しました: ${err.message}\n${err.stderr || ""}`
    );
  }

  // デプロイURLをブラウザで開く
  try {
    const open = (await import("open")).default;
    await open(url);
  } catch {
    // ブラウザ起動失敗は無視
  }

  // デプロイ情報を保存
  const deployInfo: DeployResult = {
    projectName,
    url,
    production,
    timestamp: new Date().toISOString(),
  };

  await fs.writeFile(
    path.join(projectDir, "deploy-info.json"),
    JSON.stringify(deployInfo, null, 2),
    "utf-8"
  );

  return deployInfo;
}
