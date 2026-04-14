export interface SitemapPage {
  url: string;
  title: string;
  depth: number;
  type: "top" | "list" | "detail" | "form" | "other";
  children: string[];
}

export interface SitemapResult {
  projectName: string;
  baseUrl: string;
  crawledAt: string;
  pages: SitemapPage[];
  totalPages: number;
  tree: SitemapTreeNode;
}

export interface SitemapTreeNode {
  url: string;
  title: string;
  children: SitemapTreeNode[];
}

export type PreviewType =
  | "sitemap"
  | "comparison"
  | "audit-report"
  | "security-report"
  | "gallery"
  | "live-site"
  | "deployed";

export interface PreviewData {
  projectName: string;
  outputDir: string;
  [key: string]: unknown;
}
