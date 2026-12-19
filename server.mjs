#!/usr/bin/env node
// Zero-dependency local dev server for JIPSA.
// Serves public/ as static files and routes /api/* to the same Vercel serverless handlers.
//
//   node server.mjs        →  http://localhost:3000
//
// Reads an optional .env file from the project root (without overriding existing env vars).

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';

import chatHandler from './api/chat.js';
import configHandler from './api/config.js';
import searchHandler from './api/search.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');

function loadEnvFile(file) {
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile(path.join(ROOT, '.env'));

const ROUTES = {
  '/api/chat': chatHandler,
  '/api/config': configHandler,
  '/api/search': searchHandler,
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

function sendText(res, status, text, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS, ...extra });
  res.end(text);
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
  res.end(JSON.stringify(payload));
}

async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendText(res, 400, 'Bad request');
  }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const target = path.resolve(PUBLIC_DIR, relative);
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + path.sep)) {
    return sendText(res, 403, 'Forbidden');
  }
  try {
    const info = await stat(target);
    if (info.isDirectory()) return serveStatic(req, res, `${decoded.replace(/\/$/, '')}/index.html`);
    const data = await readFile(target);
    const type = MIME[path.extname(target).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=300',
      ...SECURITY_HEADERS,
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    sendText(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const handler = ROUTES[pathname];
    if (handler) {
      req.query = Object.fromEntries(url.searchParams.entries());
      await handler(req, res);
      return;
    }
    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'not_found', message: '존재하지 않는 API 경로입니다.' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    }
    await serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[jipsa] request failed:', err?.message || err);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal_error', message: '서버 오류가 발생했습니다.' });
    else res.end();
  }
});

const port = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
server.listen(port, () => {
  const configured = Boolean((process.env.NEBIUS_API_KEY || '').trim());
  console.log(`JIPSA local server → http://localhost:${port} (${configured ? 'LIVE mode: Nebius Token Factory' : 'DEMO mode: sample data'})`);
  if (!configured) console.log('Tip: copy .env.example to .env and set NEBIUS_API_KEY / TAVILY_API_KEY to switch to live mode.');
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
