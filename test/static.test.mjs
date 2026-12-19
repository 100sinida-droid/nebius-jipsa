import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('required hackathon files exist', async () => {
  for (const rel of ['LICENSE', 'README.md', 'ARCHITECTURE.md', '.env.example', 'package.json', 'vercel.json', 'public/index.html', 'public/app.js', 'public/styles.css', 'server.mjs']) {
    await access(path.join(ROOT, rel));
  }
  const license = await readFile(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.match(license, /^MIT License/);
});

test('index.html has no inline scripts/handlers (CSP-safe)', async () => {
  const html = await readFile(path.join(ROOT, 'public/index.html'), 'utf8');
  assert.match(html, /<script type="module" src="\/app\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\/styles\.css">/);
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, 'no inline <script> without src');
  assert.equal(/\son(click|load|error|submit|change|input)\s*=/i.test(html), false, 'no inline event handlers');
  assert.equal(/<style[\s>]/i.test(html), false, 'no inline <style>');
  assert.match(html, /<html lang="ko">/);
  assert.match(html, /name="viewport"/);
});

test('front-end code avoids unsafe HTML sinks', async () => {
  const js = await readFile(path.join(ROOT, 'public/app.js'), 'utf8');
  assert.equal(js.includes('innerHTML'), false);
  assert.equal(js.includes('outerHTML'), false);
  assert.equal(js.includes('document.write'), false);
  assert.equal(/\beval\s*\(/.test(js), false);
  assert.ok(js.includes("fetch('/api/chat'"));
  assert.ok(js.includes("fetch('/api/search'"));
  assert.ok(js.includes("fetch('/api/config'"));
});

test('.env.example contains no real values', async () => {
  const envExample = await readFile(path.join(ROOT, '.env.example'), 'utf8');
  for (const line of envExample.split(/\r?\n/)) {
    if (/^(NEBIUS_API_KEY|TAVILY_API_KEY|NEBIUS_MODEL)=/.test(line)) {
      assert.equal(line.endsWith('='), true, `${line} must be blank in the template`);
    }
  }
});

test('vercel.json is valid JSON with security headers and function duration', async () => {
  const raw = await readFile(path.join(ROOT, 'vercel.json'), 'utf8');
  const cfg = JSON.parse(raw);
  assert.equal(cfg.outputDirectory, 'public');
  assert.equal(cfg.functions['api/*.js'].maxDuration, 60);
  assert.ok(cfg.headers.some((h) => h.headers.some((x) => x.key === 'Content-Security-Policy')));
});

test('server.mjs does not embed secrets and reads only env vars', async () => {
  const server = await readFile(path.join(ROOT, 'server.mjs'), 'utf8');
  assert.ok(server.includes('NEBIUS_API_KEY'));
  assert.equal(/tvly-[A-Za-z0-9]{10,}/.test(server), false);
});
