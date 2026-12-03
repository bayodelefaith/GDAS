import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { chromium, type Browser } from 'playwright-core';

/** Turns finished HTML into PDF bytes. A seam, so tests and other environments can swap the engine. */
export interface PdfRenderer {
  render(html: string, opts: PdfRenderOptions): Promise<Buffer>;
  close(): Promise<void>;
}
export interface PdfRenderOptions {
  /** `ROLL` is a till-roll receipt (width in mm, height fitted to the content); `A4` is a normal page. */
  layout: 'ROLL' | 'A4';
  widthMm?: number;
  /** A4 turned sideways, for wide report tables. */
  landscape?: boolean;
}
export const PDF_RENDERER = Symbol('PDF_RENDERER');

const MM_TO_PX = 96 / 25.4;

/**
 * Chromium through Playwright (docs/02: PDFs are rendered in the worker). One browser per process, reused across jobs;
 * every job gets its own isolated context that is closed afterwards. Network access from the page is blocked: documents
 * are self-contained (the logo is inlined), so nothing in a document can make the server fetch a URL.
 */
@Injectable()
export class PlaywrightPdfRenderer implements PdfRenderer, OnModuleDestroy {
  private browser: Promise<Browser> | null = null;

  private launch(): Promise<Browser> {
    if (!this.browser) {
      // Inside a container the process often runs as root, where Chromium refuses to start with its sandbox on.
      const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
      this.browser = chromium
        .launch({ headless: true, args: asRoot ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] })
        .then((b) => {
          b.on('disconnected', () => {
            this.browser = null; // a crashed browser is relaunched on the next job
          });
          return b;
        })
        .catch((e: unknown) => {
          this.browser = null;
          throw e;
        });
    }
    return this.browser;
  }

  async render(html: string, opts: PdfRenderOptions): Promise<Buffer> {
    const browser = await this.launch();
    const widthMm = opts.widthMm ?? 80;
    const context = await browser.newContext({
      viewport:
        opts.layout === 'ROLL'
          ? { width: Math.round(widthMm * MM_TO_PX), height: 800 }
          : { width: 794, height: 1123 },
    });
    try {
      await context.route('**/*', (route) => {
        const url = route.request().url();
        return url.startsWith('data:') || url.startsWith('about:')
          ? route.continue()
          : route.abort();
      });
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      if (opts.layout === 'ROLL') {
        // Runs inside the page, where `document` exists; a string keeps browser types out of this Node project.
        const heightPx = Number(
          await page.evaluate('Math.ceil(document.documentElement.scrollHeight)'),
        );
        const pdf = await page.pdf({
          width: `${widthMm}mm`,
          height: `${heightPx + 12}px`,
          printBackground: true,
          margin: { top: '2mm', bottom: '2mm', left: '2mm', right: '2mm' },
        });
        return Buffer.from(pdf);
      }
      const pdf = await page.pdf({
        format: 'A4',
        landscape: opts.landscape ?? false,
        printBackground: true,
        margin: { top: '15mm', bottom: '15mm', left: '15mm', right: '15mm' },
      });
      return Buffer.from(pdf);
    } finally {
      await context.close();
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    if (b) await (await b).close().catch(() => undefined);
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
