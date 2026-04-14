import express from "express";
import type { Server } from "http";
import path from "path";
import { CONFIG } from "../config";
import type { PreviewType } from "./types";

export class PreviewServer {
  private server: Server | null = null;
  private currentPort: number = CONFIG.preview.port;

  async startPreview(
    type: PreviewType,
    data: Record<string, unknown>,
    outputDir: string
  ): Promise<string> {
    await this.stopPreview();

    const app = express();
    app.use(express.static(path.resolve(__dirname, "..", "preview", "static")));

    switch (type) {
      case "sitemap":
        this.setupSitemapRoutes(app, data, outputDir);
        break;
      case "comparison":
        this.setupComparisonRoutes(app, data, outputDir);
        break;
      case "audit-report":
      case "security-report":
        this.setupReportRoutes(app, type, data, outputDir);
        break;
      case "gallery":
        this.setupGalleryRoutes(app, data, outputDir);
        break;
      case "live-site":
        app.use(express.static(outputDir));
        break;
      default:
        break;
    }

    const port = await this.findAvailablePort(this.currentPort);
    this.currentPort = port;

    return new Promise((resolve, reject) => {
      this.server = app.listen(port, () => {
        const url = `http://localhost:${port}`;
        // Dynamic import for ESM-only 'open' package
        import("open").then((mod) => {
          const openFn = mod.default;
          openFn(url).catch(() => {
            // Browser open failed — user can open manually
          });
        });
        resolve(url);
      });
      this.server.on("error", reject);
    });
  }

  async stopPreview(): Promise<void> {
    if (this.server) {
      return new Promise((resolve) => {
        this.server!.close(() => {
          this.server = null;
          resolve();
        });
      });
    }
  }

  private setupSitemapRoutes(
    app: express.Express,
    data: Record<string, unknown>,
    outputDir: string
  ): void {
    app.get("/", (_req, res) => {
      res.send(this.renderSitemapViewer(data));
    });
    app.get("/api/sitemap", (_req, res) => {
      res.json(data);
    });
    app.use("/output", express.static(outputDir));
  }

  private setupComparisonRoutes(
    app: express.Express,
    data: Record<string, unknown>,
    outputDir: string
  ): void {
    app.get("/", (_req, res) => {
      res.send(this.renderComparison(data));
    });
    app.use("/wireframes", express.static(outputDir));
  }

  private setupReportRoutes(
    app: express.Express,
    type: string,
    data: Record<string, unknown>,
    _outputDir: string
  ): void {
    app.get("/", (_req, res) => {
      res.send(this.renderReport(type, data));
    });
    app.get("/api/report", (_req, res) => {
      res.json(data);
    });
  }

  private setupGalleryRoutes(
    app: express.Express,
    data: Record<string, unknown>,
    outputDir: string
  ): void {
    app.get("/", (_req, res) => {
      res.send(this.renderGallery(data));
    });
    app.use("/screenshots", express.static(outputDir));
  }

  private async findAvailablePort(startPort: number): Promise<number> {
    const net = await import("net");
    for (let port = startPort; port < startPort + 5; port++) {
      const available = await new Promise<boolean>((resolve) => {
        const srv = net.createServer();
        srv.once("error", () => resolve(false));
        srv.once("listening", () => {
          srv.close(() => resolve(true));
        });
        srv.listen(port);
      });
      if (available) return port;
    }
    return startPort + 10;
  }

  // --- HTML Renderers ---

  private renderSitemapViewer(data: Record<string, unknown>): string {
    return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>サイトマップビューアー - ${data.projectName || ""}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #e2e8f0; padding: 24px; }
    h1 { font-size: 1.5rem; margin-bottom: 8px; color: #38bdf8; }
    .meta { color: #94a3b8; margin-bottom: 24px; font-size: 0.875rem; }
    .stats { display: flex; gap: 16px; margin-bottom: 24px; }
    .stat { background: #1e293b; padding: 16px 24px; border-radius: 8px; }
    .stat-value { font-size: 2rem; font-weight: bold; color: #38bdf8; }
    .stat-label { font-size: 0.75rem; color: #94a3b8; }
    .tree { background: #1e293b; border-radius: 8px; padding: 16px; }
    .tree ul { list-style: none; padding-left: 24px; }
    .tree > ul { padding-left: 0; }
    .tree li { padding: 4px 0; }
    .tree a { color: #38bdf8; text-decoration: none; }
    .tree a:hover { text-decoration: underline; }
    .tree .page-type { font-size: 0.75rem; color: #94a3b8; margin-left: 8px; padding: 2px 6px; background: #334155; border-radius: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 24px; }
    th, td { padding: 8px 12px; text-align: left; border-bottom: 1px solid #334155; }
    th { color: #94a3b8; font-size: 0.75rem; text-transform: uppercase; }
    td a { color: #38bdf8; text-decoration: none; }
  </style>
</head>
<body>
  <h1>サイトマップ: ${data.projectName || ""}</h1>
  <div class="meta">${data.baseUrl || ""} | ${data.crawledAt || ""}</div>
  <div class="stats">
    <div class="stat"><div class="stat-value">${(data.totalPages as number) || 0}</div><div class="stat-label">ページ数</div></div>
  </div>
  <div class="tree" id="tree"></div>
  <table id="table">
    <thead><tr><th>URL</th><th>タイトル</th><th>深度</th><th>種別</th></tr></thead>
    <tbody id="tbody"></tbody>
  </table>
  <script>
    const data = ${JSON.stringify(data)};
    function renderTree(node, ul) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = node.url;
      a.target = '_blank';
      a.textContent = node.title || node.url;
      li.appendChild(a);
      if (node.children && node.children.length > 0) {
        const childUl = document.createElement('ul');
        node.children.forEach(c => renderTree(c, childUl));
        li.appendChild(childUl);
      }
      ul.appendChild(li);
    }
    if (data.tree) {
      const ul = document.createElement('ul');
      renderTree(data.tree, ul);
      document.getElementById('tree').appendChild(ul);
    }
    if (data.pages) {
      const tbody = document.getElementById('tbody');
      data.pages.forEach(p => {
        const tr = document.createElement('tr');
        tr.innerHTML = '<td><a href="' + p.url + '" target="_blank">' + p.url + '</a></td><td>' + (p.title||'') + '</td><td>' + p.depth + '</td><td>' + p.type + '</td>';
        tbody.appendChild(tr);
      });
    }
  </script>
</body>
</html>`;
  }

  private renderComparison(data: Record<string, unknown>): string {
    const originalUrl = data.originalUrl as string || "";
    const wireframePath = data.wireframePath as string || "/wireframes/index.html";
    return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>比較ビュー - ${data.projectName || ""}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0f172a; color: #e2e8f0; }
    .header { padding: 12px 24px; background: #1e293b; display: flex; align-items: center; gap: 16px; }
    .header h1 { font-size: 1rem; color: #38bdf8; }
    .container { display: flex; height: calc(100vh - 48px); }
    .pane { flex: 1; border: 1px solid #334155; }
    .pane-header { padding: 8px 12px; background: #334155; font-size: 0.75rem; color: #94a3b8; }
    iframe { width: 100%; height: calc(100% - 32px); border: none; background: #fff; }
  </style>
</head>
<body>
  <div class="header"><h1>比較: ${data.projectName || ""}</h1></div>
  <div class="container">
    <div class="pane">
      <div class="pane-header">元サイト</div>
      <iframe src="${originalUrl}"></iframe>
    </div>
    <div class="pane">
      <div class="pane-header">生成ワイヤーフレーム</div>
      <iframe src="${wireframePath}"></iframe>
    </div>
  </div>
</body>
</html>`;
  }

  private renderReport(
    type: string,
    data: Record<string, unknown>
  ): string {
    const title = type === "security-report" ? "セキュリティテスト" : "監査";
    const results = (data.results || []) as Array<{
      id: string;
      name: string;
      status: string;
      detail: string;
    }>;
    const pass = results.filter((r) => r.status === "PASS").length;
    const warn = results.filter((r) => r.status === "WARN").length;
    const fail = results.filter((r) => r.status === "FAIL").length;
    const total = results.length || 1;
    const score = Math.round((pass / total) * 100);

    const statusIcon = (s: string) =>
      s === "PASS" ? "&#x2705;" : s === "WARN" ? "&#x26A0;&#xFE0F;" : "&#x274C;";

    const rows = results
      .map(
        (r) =>
          `<tr class="status-${r.status.toLowerCase()}"><td>${statusIcon(r.status)}</td><td>${r.id}</td><td>${r.name}</td><td>${r.status}</td><td>${r.detail || ""}</td></tr>`
      )
      .join("");

    return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>${title}レポート - ${data.projectName || ""}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0f172a; color: #e2e8f0; padding: 24px; }
    h1 { color: #38bdf8; margin-bottom: 16px; }
    .score { font-size: 3rem; font-weight: bold; color: ${score >= 80 ? "#22c55e" : score >= 60 ? "#eab308" : "#ef4444"}; }
    .summary { display: flex; gap: 16px; margin: 16px 0; }
    .badge { padding: 8px 16px; border-radius: 8px; font-weight: bold; }
    .badge-pass { background: #166534; color: #22c55e; }
    .badge-warn { background: #713f12; color: #eab308; }
    .badge-fail { background: #7f1d1d; color: #ef4444; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; }
    th, td { padding: 8px 12px; text-align: left; border-bottom: 1px solid #334155; font-size: 0.875rem; }
    th { color: #94a3b8; font-size: 0.75rem; }
    .status-fail { background: rgba(239,68,68,0.1); }
    .status-warn { background: rgba(234,179,8,0.05); }
  </style>
</head>
<body>
  <h1>${title}レポート: ${data.projectName || ""}</h1>
  <div class="score">${score}/100</div>
  <div class="summary">
    <span class="badge badge-pass">PASS: ${pass}</span>
    <span class="badge badge-warn">WARN: ${warn}</span>
    <span class="badge badge-fail">FAIL: ${fail}</span>
  </div>
  <table>
    <thead><tr><th></th><th>ID</th><th>項目</th><th>結果</th><th>詳細</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
  }

  private renderGallery(data: Record<string, unknown>): string {
    const images = (data.images || []) as Array<{
      path: string;
      page: string;
      viewport: string;
    }>;
    const cards = images
      .map(
        (img) =>
          `<div class="card"><img src="/screenshots/${img.path}" alt="${img.page}"><div class="label">${img.page}<br><small>${img.viewport}</small></div></div>`
      )
      .join("");

    return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <title>スクリーンショット - ${data.projectName || ""}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0f172a; color: #e2e8f0; padding: 24px; }
    h1 { color: #38bdf8; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
    .card { background: #1e293b; border-radius: 8px; overflow: hidden; }
    .card img { width: 100%; height: 200px; object-fit: cover; object-position: top; }
    .label { padding: 8px 12px; font-size: 0.875rem; }
    .label small { color: #94a3b8; }
  </style>
</head>
<body>
  <h1>スクリーンショット: ${data.projectName || ""}</h1>
  <div class="grid">${cards}</div>
</body>
</html>`;
  }
}

export const previewServer = new PreviewServer();
