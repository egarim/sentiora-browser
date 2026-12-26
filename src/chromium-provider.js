// @ts-check
/**
 * Managed Playwright Chromium provider: isolated ephemeral contexts,
 * loopback-only navigation/redirect/subresource policy, semantic observation.
 * Chromium only; no CDP passthrough.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);

/** playwright-core does not export browsers.json; read it next to package.json. */
export function readBrowsersManifest() {
  const pkgPath = require.resolve('playwright-core/package.json');
  return JSON.parse(fs.readFileSync(new URL('browsers.json', 'file://' + pkgPath), 'utf8'));
}

export class MissingBrowserError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'MissingBrowserError';
    this.code = 'BROWSER_MISSING';
    this.status = 'NOT_RUN';
  }
}

export class NavigationBlockedError extends Error {
  /** @param {string} url */
  constructor(url) {
    super('Navigation blocked by loopback-only policy: ' + url);
    this.name = 'NavigationBlockedError';
    this.code = 'NAVIGATION_BLOCKED';
    this.url = url;
  }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** @param {string} raw */
export function isLoopbackUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (raw === 'about:blank') return true;
  return (u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK_HOSTS.has(u.hostname);
}

/** Chromium revision pinned by the installed playwright-core. */
export function chromiumRevision() {
  const manifest = readBrowsersManifest();
  return manifest.browsers.find((/** @type {any} */ b) => b.name === 'chromium').revision;
}

/** Parse Playwright aria snapshot YAML into {role, name} entries. */
export function parseAriaSnapshot(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = /^\s*-\s+([a-z]+)(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(line);
    if (m) out.push({ role: m[1], name: m[2] === undefined ? '' : m[2].replace(/\\(.)/g, '$1') });
  }
  return out;
}

class ManagedPage {
  /** @param {import('playwright').Page} page @param {Set<string>} blocked */
  constructor(page, blocked) { this.page = page; this.blocked = blocked; }

  /** @param {string} url */
  async goto(url) {
    if (!isLoopbackUrl(url)) throw new NavigationBlockedError(url);
    this.blocked.clear();
    try {
      await this.page.goto(url, { waitUntil: 'load' });
    } catch (err) {
      if (this.blocked.size) throw new NavigationBlockedError([...this.blocked][0]);
      throw err;
    }
    if (this.blocked.size) throw new NavigationBlockedError([...this.blocked][0]);
  }

  async observe() {
    const text = await this.page.locator('body').ariaSnapshot();
    return { url: this.page.url(), title: await this.page.title(), nodes: parseAriaSnapshot(text) };
  }

  async localStorage() {
    return this.page.evaluate(() => Object.fromEntries(Object.entries(window.localStorage)));
  }

  /** @param {string} key @param {string} value */
  async setLocalStorage(key, value) {
    await this.page.evaluate(([k, v]) => window.localStorage.setItem(k, v), [key, value]);
  }
}

class ManagedContext {
  /** @param {import('playwright').BrowserContext} ctx */
  constructor(ctx) {
    this.ctx = ctx;
    this.isClosed = false;
    this.blocked = new Set();
    ctx.on('close', () => { this.isClosed = true; });
  }

  async init() {
    await this.ctx.route('**/*', (route) => {
      const url = route.request().url();
      if (isLoopbackUrl(url)) return route.continue();
      this.blocked.add(url);
      return route.abort('blockedbyclient');
    });
  }

  async newPage() { return new ManagedPage(await this.ctx.newPage(), this.blocked); }

  /** @param {string} name @param {string} value @param {string} url */
  async setCookie(name, value, url) { await this.ctx.addCookies([{ name, value, url }]); }
  async cookies() { return this.ctx.cookies(); }

  async close() {
    if (this.isClosed) return;
    await this.ctx.close();
    this.isClosed = true;
  }
}

export class ChromiumProvider {
  /** @param {{executablePath?: string}} [opts] */
  constructor(opts = {}) {
    this.executablePath = opts.executablePath;
    /** @type {Promise<import('playwright').Browser> | null} */
    this.browser = null;
    this.revision = chromiumRevision();
  }

  async #launch() {
    if (this.executablePath && !fs.existsSync(this.executablePath)) {
      throw new MissingBrowserError('Chromium executable not found: ' + this.executablePath);
    }
    try {
      return await chromium.launch({ executablePath: this.executablePath, args: ['--no-proxy-server'] });
    } catch (err) {
      if (/Executable doesn't exist|executable.*(not found|doesn't exist)/i.test(String(err && err.message))) {
        throw new MissingBrowserError('Chromium is not installed (run `npx playwright install chromium`)');
      }
      throw err;
    }
  }

  async createContext() {
    if (!this.browser) {
      this.browser = this.#launch();
      this.browser.catch(() => { this.browser = null; });
    }
    const browser = await this.browser;
    const ctx = new ManagedContext(await browser.newContext({ serviceWorkers: 'block' }));
    await ctx.init();
    return ctx;
  }

  async close() {
    const b = this.browser;
    this.browser = null;
    if (b) await (await b).close();
  }
}
