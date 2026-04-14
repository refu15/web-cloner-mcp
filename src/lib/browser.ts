import { chromium, Browser, Page } from "playwright";
import { CONFIG } from "../config";

export class BrowserManager {
  private browser: Browser | null = null;

  async getBrowser(): Promise<Browser> {
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({ headless: true });
    }
    return this.browser;
  }

  async getPageContent(
    url: string
  ): Promise<{ html: string; css: string[]; title: string }> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
    try {
      await page.goto(url, {
        waitUntil: CONFIG.crawl.waitUntil,
        timeout: CONFIG.crawl.timeout,
      });

      const html = await page.content();

      const css = await page.evaluate(() => {
        const sheets: string[] = [];
        for (const sheet of document.styleSheets) {
          try {
            const rules = Array.from(sheet.cssRules);
            sheets.push(rules.map((r) => r.cssText).join("\n"));
          } catch {
            // CORS-restricted external CSS — skip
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

  async extractLinks(page: Page, baseOrigin: string): Promise<string[]> {
    const links = await page.evaluate((origin: string) => {
      const anchors = Array.from(document.querySelectorAll("a[href]"));
      return anchors
        .map((a) => {
          try {
            const href = (a as HTMLAnchorElement).href;
            const u = new URL(href);
            if (u.origin === origin) {
              u.hash = "";
              u.search = "";
              return u.href;
            }
          } catch {
            // invalid URL
          }
          return null;
        })
        .filter((x): x is string => x !== null);
    }, baseOrigin);

    return [...new Set(links)];
  }

  async screenshot(
    url: string,
    viewport: { width: number; height: number }
  ): Promise<Buffer> {
    const browser = await this.getBrowser();
    const page = await browser.newPage();
    try {
      await page.setViewportSize(viewport);
      await page.goto(url, {
        waitUntil: CONFIG.crawl.waitUntil,
        timeout: CONFIG.crawl.timeout,
      });
      return (await page.screenshot({ fullPage: true })) as Buffer;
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

// Singleton
export const browserManager = new BrowserManager();
