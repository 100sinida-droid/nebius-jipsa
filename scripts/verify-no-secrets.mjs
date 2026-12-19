#!/usr/bin/env node
// Pre-commit guard: make sure no API keys or secrets are about to be published,
// and that required hackathon files exist.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', '.vercel', 'coverage']);

const REQUIRED_FILES = ['LICENSE', 'README.md', 'ARCHITECTURE.md', '.env.example', 'package.json', 'vercel.json', 'public/index.html'];

const SECRET_PATTERNS = [
  { name: 'Tavily key', re: /tvly-[A-Za-z0-9_-]{8,}/g },
  { name: 'OpenAI-style key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'GitHub token', re: /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g },
  { name: 'Private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

const ENV_VALUE_PATTERNS = [
  /^(NEBIUS_API_KEY|TAVILY_API_KEY|VERCEL_TOKEN|NETLIFY_TOKEN|GEMINI_API_KEY)\s*=\s*(.+)$/,
];

const PLACEHOLDER_HINTS = ['...', '<', '>', '$', 'your', 'example', 'xxx', 'changeme'];

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function looksPlaceholder(value) {
  const v = value.trim().replace(/^["']|["']$/g, '').toLowerCase();
  if (!v) return true;
  return PLACEHOLDER_HINTS.some((hint) => v.includes(hint));
}

const problems = [];

for (const rel of REQUIRED_FILES) {
  try {
    await readFile(path.join(ROOT, rel));
  } catch {
    problems.push(`missing required file: ${rel}`);
  }
}

const files = await walk(ROOT);
for (const file of files) {
  const rel = path.relative(ROOT, file);
  if (rel === path.join('scripts', 'verify-no-secrets.mjs')) continue;
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\u0000')) continue; // binary

  for (const { name, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      problems.push(`${rel}: looks like a real ${name} (…${m[0].slice(-4)})`);
    }
  }

  if (rel.endsWith('.env.example') || rel.startsWith('public/') === false) {
    // Only inspect env-style assignments in text files; skip the .env.example blank template.
  }
  if (rel !== '.env.example') {
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(ENV_VALUE_PATTERNS[0]);
      if (m && m[2] && !looksPlaceholder(m[2])) {
        problems.push(`${rel}: env-like assignment with a value for ${m[1]}`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error('✖ potential secret / packaging problems found:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`✔ no secrets detected; ${files.length} files scanned; required files present.`);
