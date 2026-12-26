import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {
  ChromiumProvider, MissingBrowserError, chromiumRevision, readBrowsersManifest,
} from '../src/chromium-provider.js';
import { startFixture } from '../research/multi-engine/fixture.mjs';

const root = new URL('..', import.meta.url);
const provider = new ChromiumProvider();
let fixture;
let extra; // loopback server with custom pages
let extraUrl;
let browserAvailable = true;
let reason = '';

before(async () => {
  fixture = await startFixture();
  extra = http.createServer((req, res) => {
    if (req.url === '/to-external') { res.writeHead(302, { Location: 'http://example.com/' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><title>t</title><h1>Example</h1><button>Submit</button>');
  });
  await new Promise((r) => extra.listen(0, '127.0.0.1', r));
  extraUrl = 'http://127.0.0.1:' + extra.address().port;
  try {
    await (await provider.createContext()).close();
  } catch (e) {
    if (e instanceof MissingBrowserError) { browserAvailable = false; reason = e.message; } else throw e;
  }
});
after(async () => {
  await provider.close();
  await extra.close();
  await fixture.close();
});

const needsBrowser = (name, fn) => test(name, async (t) => {
  if (!browserAvailable) return t.skip('NOT_RUN: ' + reason);
  await fn(t);
});

test('pins Playwright Chromium', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(new URL('package-lock.json', root), 'utf8'));
  const v = pkg.dependencies.playwright;
  assert.match(v, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.packages['node_modules/playwright'].version, v);
  const manifest = readBrowsersManifest();
  const rev = manifest.browsers.find((b) => b.name === 'chromium').revision;
  assert.equal(provider.revision, rev);
  assert.equal(chromiumRevision(), rev);
});

needsBrowser('creates and closes an ephemeral context', async () => {
  const ctx = await provider.createContext();
  assert.ok(ctx);
  assert.equal(ctx.isClosed, false);
  await ctx.close();
  assert.equal(ctx.isClosed, true);
  const again = await provider.createContext();
  assert.ok(again);
  await again.close();
});

needsBrowser('isolates storage between contexts', async () => {
  const a = await provider.createContext();
  const b = await provider.createContext();
  try {
    await a.setCookie('secret', 'value-a', fixture.baseUrl);
    const pa = await a.newPage();
    await pa.goto(fixture.baseUrl + '/static');
    await pa.setLocalStorage('k', 'value-a');
    assert.equal((await pa.localStorage()).k, 'value-a');
    const pb = await b.newPage();
    await pb.goto(fixture.baseUrl + '/static');
    assert.ok(!JSON.stringify(await b.cookies()).includes('value-a'));
    assert.ok(!JSON.stringify(await pb.localStorage()).includes('value-a'));
  } finally { await a.close(); await b.close(); }
});

needsBrowser('blocks non-loopback navigation and redirects', async () => {
  const ctx = await provider.createContext();
  try {
    const page = await ctx.newPage();
    await page.goto(fixture.baseUrl + '/static');
    await assert.rejects(page.goto('http://example.com'), { code: 'NAVIGATION_BLOCKED' });
    await assert.rejects(page.goto(extraUrl + '/to-external'), { code: 'NAVIGATION_BLOCKED' });
  } finally { await ctx.close(); }
});

needsBrowser('observes semantic roles and names', async () => {
  const ctx = await provider.createContext();
  try {
    const page = await ctx.newPage();
    await page.goto(extraUrl + '/');
    const obs = await page.observe();
    assert.ok(obs.nodes.some((n) => n.role === 'heading' && n.name === 'Example'));
    assert.ok(obs.nodes.some((n) => n.role === 'button' && n.name === 'Submit'));
  } finally { await ctx.close(); }
});

test('reports missing browser as typed error and NOT_RUN', async () => {
  const p = new ChromiumProvider({ executablePath: '/nonexistent/chromium' });
  await assert.rejects(p.createContext(), (e) => {
    assert.ok(e instanceof MissingBrowserError);
    assert.equal(e.code, 'BROWSER_MISSING');
    assert.equal(e.status, 'NOT_RUN');
    return true;
  });
});
