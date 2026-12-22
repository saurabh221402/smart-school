import { existsSync } from 'node:fs';
import { type Browser, chromium } from 'playwright-core';

export interface PdfRenderer {
  pdf(html: string): Promise<Buffer>;
  close(): Promise<void>;
}

const CANDIDATES = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

export function chromiumPath(): string | null {
  const env = process.env.CHROMIUM_PATH;
  if (env) return existsSync(env) ? env : null;
  return CANDIDATES.find((p) => existsSync(p)) ?? null;
}

/**
 * Headless Chromium printing HTML to A4 PDF (FR-EXM-05). One browser per run, one page per
 * card; JavaScript and network are off because the HTML is self-contained.
 */
export async function chromiumRenderer(): Promise<PdfRenderer> {
  const executablePath = chromiumPath();
  if (!executablePath) throw new Error('Chromium not found: set CHROMIUM_PATH');
  const browser: Browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'] });
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
  return {
    async pdf(html: string) {
      const page = await context.newPage();
      try {
        await page.setContent(html, { waitUntil: 'load', timeout: 20_000 });
        return await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
      } finally {
        await page.close();
      }
    },
    async close() {
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
    },
  };
}
