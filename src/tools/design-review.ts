import path from "path";
import fs from "fs/promises";
import express from "express";
import type { Server } from "http";
import { CONFIG } from "../config";
import type { SitemapResult } from "../lib/types";

export interface DesignReviewPage {
  url: string;
  title: string;
  wireframeFile: string;
  status: "pending" | "approved" | "revision";
  comments: string[];
}

export interface DesignReviewResult {
  projectName: string;
  pages: DesignReviewPage[];
  previewUrl: string;
}

/**
 * デザインレビュー画面を起動する
 * - 元サイトと生成ワイヤーフレームの比較
 * - デザインチェックリスト（カラー/フォント/余白/レイアウト等）
 * - ページ単位の承認/差し戻し+コメント
 * - レビュー結果をJSONに保存
 */
export async function designReview(params: {
  projectName: string;
  pageUrl?: string;
}): Promise<DesignReviewResult> {
  const { projectName, pageUrl } = params;
  const projectDir = path.join(CONFIG.outputDir, projectName);
  const wireframeDir = path.join(projectDir, "wireframes");

  // サイトマップ読み込み
  const sitemapPath = path.join(projectDir, "sitemap.json");
  const sitemapData = JSON.parse(
    await fs.readFile(sitemapPath, "utf-8")
  ) as SitemapResult;

  // 既存のレビュー結果があれば読み込み
  const reviewPath = path.join(projectDir, "design-review.json");
  let existingReview: DesignReviewPage[] = [];
  try {
    const data = await fs.readFile(reviewPath, "utf-8");
    existingReview = JSON.parse(data);
  } catch { /* 初回 */ }

  // ページ一覧を構築
  const targetPages = pageUrl
    ? sitemapData.pages.filter((p) => p.url === pageUrl)
    : sitemapData.pages;

  const pages: DesignReviewPage[] = targetPages.map((p) => {
    const filename = urlToFilename(p.url, sitemapData.baseUrl);
    const existing = existingReview.find((r) => r.url === p.url);
    return {
      url: p.url,
      title: p.title,
      wireframeFile: filename,
      status: existing?.status || "pending",
      comments: existing?.comments || [],
    };
  });

  // レビューサーバー起動
  const { server, port } = await startReviewServer(
    projectName,
    pages,
    sitemapData.baseUrl,
    wireframeDir,
    reviewPath
  );

  // 保持（cleanup用）
  reviewServer = server;

  const previewUrl = `http://localhost:${port}`;

  // ブラウザ起動
  try {
    const open = (await import("open")).default;
    await open(previewUrl);
  } catch { /* skip */ }

  return { projectName, pages, previewUrl };
}

let reviewServer: Server | null = null;

export function closeReviewServer(): void {
  if (reviewServer) {
    reviewServer.close();
    reviewServer = null;
  }
}

// === レビューサーバー ===

async function startReviewServer(
  projectName: string,
  pages: DesignReviewPage[],
  baseUrl: string,
  wireframeDir: string,
  reviewSavePath: string
): Promise<{ server: Server; port: number }> {
  closeReviewServer();

  const app = express();
  app.use(express.json());
  app.use("/wireframes", express.static(wireframeDir));

  // メインページ
  app.get("/", (_req, res) => {
    res.send(renderReviewApp(projectName, pages, baseUrl));
  });

  // API: レビュー状態取得
  app.get("/api/review", (_req, res) => {
    res.json(pages);
  });

  // API: レビュー結果保存
  app.post("/api/review", (req, res) => {
    const updates = req.body as DesignReviewPage[];
    for (const update of updates) {
      const page = pages.find((p) => p.url === update.url);
      if (page) {
        page.status = update.status;
        page.comments = update.comments;
      }
    }
    // JSONファイルに保存
    fs.writeFile(reviewSavePath, JSON.stringify(pages, null, 2), "utf-8")
      .then(() => res.json({ ok: true }))
      .catch((err) => res.status(500).json({ error: err.message }));
  });

  // API: 1ページ承認
  app.post("/api/review/:index/approve", (req, res) => {
    const idx = parseInt(req.params.index, 10);
    if (pages[idx]) {
      pages[idx].status = "approved";
      fs.writeFile(reviewSavePath, JSON.stringify(pages, null, 2), "utf-8");
      res.json({ ok: true, page: pages[idx] });
    } else {
      res.status(404).json({ error: "page not found" });
    }
  });

  // API: 1ページ差し戻し
  app.post("/api/review/:index/revision", (req, res) => {
    const idx = parseInt(req.params.index, 10);
    const { comment } = req.body || {};
    if (pages[idx]) {
      pages[idx].status = "revision";
      if (comment) pages[idx].comments.push(comment);
      fs.writeFile(reviewSavePath, JSON.stringify(pages, null, 2), "utf-8");
      res.json({ ok: true, page: pages[idx] });
    } else {
      res.status(404).json({ error: "page not found" });
    }
  });

  const port = CONFIG.preview.port + 10; // 3466

  return new Promise((resolve, reject) => {
    const server = app.listen(port, () => {
      resolve({ server, port });
    });
    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        const s2 = app.listen(port + 1, () => resolve({ server: s2, port: port + 1 }));
        s2.on("error", reject);
      } else {
        reject(err);
      }
    });
  });
}

// === HTML レンダリング ===

function renderReviewApp(
  projectName: string,
  pages: DesignReviewPage[],
  baseUrl: string
): string {
  const pagesJson = JSON.stringify(pages);

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>デザインレビュー - ${projectName}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f172a; color: #e2e8f0; }

    /* Header */
    .header { padding: 12px 24px; background: #1e293b; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #334155; }
    .header h1 { font-size: 1rem; color: #38bdf8; }
    .header .stats { display: flex; gap: 12px; font-size: 0.8rem; }
    .badge { padding: 4px 10px; border-radius: 12px; font-weight: 600; font-size: 0.75rem; }
    .badge-pending { background: #334155; color: #94a3b8; }
    .badge-approved { background: #166534; color: #4ade80; }
    .badge-revision { background: #7f1d1d; color: #f87171; }

    /* Layout */
    .layout { display: flex; height: calc(100vh - 49px); }
    .sidebar { width: 260px; background: #1e293b; overflow-y: auto; border-right: 1px solid #334155; }
    .main { flex: 1; display: flex; flex-direction: column; }

    /* Sidebar page list */
    .page-item { padding: 12px 16px; cursor: pointer; border-bottom: 1px solid #334155; transition: background 0.15s; }
    .page-item:hover { background: #334155; }
    .page-item.active { background: #0f4c81; border-left: 3px solid #38bdf8; }
    .page-item .title { font-size: 0.85rem; margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .page-item .url { font-size: 0.7rem; color: #64748b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .page-item .status { margin-top: 4px; }

    /* Comparison panes */
    .compare { flex: 1; display: flex; }
    .pane { flex: 1; display: flex; flex-direction: column; }
    .pane-header { padding: 6px 12px; background: #334155; font-size: 0.75rem; color: #94a3b8; text-align: center; }
    .pane iframe { flex: 1; width: 100%; border: none; background: #fff; }

    /* Bottom panel */
    .review-panel { background: #1e293b; border-top: 1px solid #334155; padding: 16px 24px; }
    .checklist { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; margin-bottom: 12px; }
    .check-item { display: flex; align-items: center; gap: 8px; font-size: 0.8rem; padding: 6px 10px; background: #0f172a; border-radius: 6px; cursor: pointer; user-select: none; }
    .check-item input { accent-color: #38bdf8; }
    .check-item.checked { background: #164e3a; }

    .actions { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
    .btn { padding: 8px 20px; border: none; border-radius: 6px; font-size: 0.85rem; font-weight: 600; cursor: pointer; transition: opacity 0.15s; }
    .btn:hover { opacity: 0.85; }
    .btn-approve { background: #22c55e; color: #fff; }
    .btn-revision { background: #ef4444; color: #fff; }
    .btn-skip { background: #334155; color: #94a3b8; }

    .comment-input { flex: 1; padding: 8px 12px; border: 1px solid #334155; border-radius: 6px; background: #0f172a; color: #e2e8f0; font-size: 0.85rem; }
    .comment-input::placeholder { color: #64748b; }

    /* Comments list */
    .comments { margin-top: 8px; }
    .comment { font-size: 0.8rem; color: #f87171; padding: 4px 0; border-bottom: 1px solid #1e293b; }
    .comment::before { content: "\\21B3  "; }

    /* Viewport switcher */
    .viewport-switch { display: flex; gap: 4px; }
    .vp-btn { padding: 4px 10px; border: 1px solid #334155; background: transparent; color: #94a3b8; border-radius: 4px; cursor: pointer; font-size: 0.7rem; }
    .vp-btn.active { background: #38bdf8; color: #0f172a; border-color: #38bdf8; }
  </style>
</head>
<body>
  <div class="header">
    <h1>デザインレビュー: ${projectName}</h1>
    <div class="stats">
      <span class="badge badge-approved" id="stat-approved">0 承認</span>
      <span class="badge badge-revision" id="stat-revision">0 差し戻し</span>
      <span class="badge badge-pending" id="stat-pending">0 未確認</span>
      <div class="viewport-switch">
        <button class="vp-btn active" onclick="setViewport('100%')">PC</button>
        <button class="vp-btn" onclick="setViewport('768px')">Tablet</button>
        <button class="vp-btn" onclick="setViewport('375px')">SP</button>
      </div>
    </div>
  </div>

  <div class="layout">
    <div class="sidebar" id="sidebar"></div>
    <div class="main">
      <div class="compare" id="compare">
        <div class="pane">
          <div class="pane-header">元サイト</div>
          <iframe id="frame-original" src="about:blank"></iframe>
        </div>
        <div class="pane" id="wireframe-pane">
          <div class="pane-header">生成ワイヤーフレーム</div>
          <iframe id="frame-wireframe" src="about:blank"></iframe>
        </div>
      </div>

      <div class="review-panel">
        <div class="checklist" id="checklist"></div>
        <div class="actions">
          <button class="btn btn-approve" onclick="approvePage()">承認</button>
          <button class="btn btn-revision" onclick="revisionPage()">差し戻し</button>
          <input class="comment-input" id="comment" placeholder="修正コメント（差し戻し時に入力）" onkeydown="if(event.key==='Enter')revisionPage()">
          <button class="btn btn-skip" onclick="nextPage()">次へ</button>
        </div>
        <div class="comments" id="comments"></div>
      </div>
    </div>
  </div>

  <script>
    const pages = ${pagesJson};
    const baseUrl = "${baseUrl}";
    let currentIdx = 0;

    const DESIGN_CHECKLIST = [
      { id: 'layout', label: 'レイアウト構成' },
      { id: 'color', label: 'カラー・配色' },
      { id: 'font', label: 'フォント・文字サイズ' },
      { id: 'spacing', label: '余白・間隔' },
      { id: 'image', label: '画像・アイコン' },
      { id: 'nav', label: 'ナビゲーション' },
      { id: 'header', label: 'ヘッダー' },
      { id: 'footer', label: 'フッター' },
      { id: 'cta', label: 'CTA・ボタン' },
      { id: 'responsive', label: 'レスポンシブ感' },
      { id: 'text', label: 'テキスト内容' },
      { id: 'overall', label: '全体的な印象' },
    ];

    function init() {
      renderSidebar();
      renderChecklist();
      selectPage(0);
      updateStats();
    }

    function renderSidebar() {
      const sb = document.getElementById('sidebar');
      sb.innerHTML = pages.map((p, i) =>
        '<div class="page-item' + (i === currentIdx ? ' active' : '') + '" onclick="selectPage(' + i + ')">' +
        '<div class="title">' + (p.title || 'Untitled') + '</div>' +
        '<div class="url">' + p.url + '</div>' +
        '<div class="status"><span class="badge badge-' + p.status + '">' +
        (p.status === 'approved' ? '承認済' : p.status === 'revision' ? '差し戻し' : '未確認') +
        '</span></div></div>'
      ).join('');
    }

    function renderChecklist() {
      const cl = document.getElementById('checklist');
      cl.innerHTML = DESIGN_CHECKLIST.map(c =>
        '<label class="check-item" id="check-' + c.id + '">' +
        '<input type="checkbox" onchange="toggleCheck(this, \\'' + c.id + '\\')">' +
        c.label + '</label>'
      ).join('');
    }

    function toggleCheck(input, id) {
      const el = document.getElementById('check-' + id);
      if (input.checked) el.classList.add('checked');
      else el.classList.remove('checked');
    }

    function selectPage(idx) {
      currentIdx = idx;
      const page = pages[idx];
      document.getElementById('frame-original').src = page.url;
      document.getElementById('frame-wireframe').src = '/wireframes/' + page.wireframeFile;
      renderSidebar();
      renderComments();
      // チェックリストリセット
      document.querySelectorAll('.check-item input').forEach(cb => {
        cb.checked = false;
        cb.parentElement.classList.remove('checked');
      });
    }

    function renderComments() {
      const el = document.getElementById('comments');
      const page = pages[currentIdx];
      el.innerHTML = page.comments.map(c => '<div class="comment">' + c + '</div>').join('');
    }

    function approvePage() {
      fetch('/api/review/' + currentIdx + '/approve', { method: 'POST' })
        .then(r => r.json())
        .then(() => {
          pages[currentIdx].status = 'approved';
          updateStats();
          renderSidebar();
          nextPage();
        });
    }

    function revisionPage() {
      const comment = document.getElementById('comment').value.trim();
      fetch('/api/review/' + currentIdx + '/revision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comment: comment || '修正が必要です' })
      })
        .then(r => r.json())
        .then(data => {
          pages[currentIdx].status = 'revision';
          if (comment) pages[currentIdx].comments.push(comment);
          document.getElementById('comment').value = '';
          updateStats();
          renderSidebar();
          renderComments();
        });
    }

    function nextPage() {
      if (currentIdx < pages.length - 1) selectPage(currentIdx + 1);
    }

    function updateStats() {
      const approved = pages.filter(p => p.status === 'approved').length;
      const revision = pages.filter(p => p.status === 'revision').length;
      const pending = pages.filter(p => p.status === 'pending').length;
      document.getElementById('stat-approved').textContent = approved + ' 承認';
      document.getElementById('stat-revision').textContent = revision + ' 差し戻し';
      document.getElementById('stat-pending').textContent = pending + ' 未確認';
    }

    function setViewport(width) {
      const pane = document.getElementById('wireframe-pane');
      const iframe = document.getElementById('frame-wireframe');
      if (width === '100%') {
        pane.style.maxWidth = '';
        iframe.style.width = '100%';
      } else {
        pane.style.maxWidth = width;
        iframe.style.width = width;
      }
      document.querySelectorAll('.vp-btn').forEach(b => b.classList.remove('active'));
      event.target.classList.add('active');
    }

    init();
  </script>
</body>
</html>`;
}

function urlToFilename(url: string, baseUrl: string): string {
  try {
    const u = new URL(url);
    let pathname = u.pathname;
    if (pathname === "/" || pathname === "") return "index.html";
    pathname = pathname.replace(/^\//, "").replace(/\/$/, "");
    pathname = pathname.replace(/\//g, "-");
    if (!pathname.endsWith(".html")) pathname += ".html";
    return pathname;
  } catch {
    return "page-" + Buffer.from(url).toString("base64url").slice(0, 20) + ".html";
  }
}
