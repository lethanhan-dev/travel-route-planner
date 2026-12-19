#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

const SECRET_PATTERNS = [
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-[A-Za-z0-9]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
];

function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exit(1);
}

function norm(p) {
  return String(p).replace(/\\/g, '/');
}

function basenameOf(p) {
  return path.basename(norm(p));
}

function isEnvFile(p) {
  const base = basenameOf(p);
  if (/^\.env\.(example|sample|template)$/i.test(base)) return false;
  if (/^\.env$/i.test(base)) return true;
  if (/^\.env\./i.test(base)) return true;
  return false;
}

let staged = [];
try {
  const out = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACMR'],
    { encoding: 'utf8' },
  );
  staged = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
} catch (e) {
  fail(`pre-commit: failed to list staged files: ${e.message}`);
}

if (staged.length === 0) {
  process.exit(0);
}

for (const file of staged) {
  if (isEnvFile(file)) {
    fail(`pre-commit: blocked staged env file "${file}" (.env files must not be committed).`);
  }
}

function readStagedContent(file) {
  const r = spawnSync('git', ['show', `:${file}`]);
  if (r.status !== 0 || r.error || !r.stdout) return null;
  const buf = r.stdout;
  if (buf.includes(0)) return null;
  return buf.toString('utf8');
}

function shouldSkipSecretScan(file) {
  const n = norm(file);
  if (n === 'scripts/pre-commit-check.mjs') return true;
  if (n.startsWith('.agents/hooks/')) return true;
  return false;
}

for (const file of staged) {
  if (shouldSkipSecretScan(file)) continue;
  const content = readStagedContent(file);
  if (content == null) continue;
  for (const re of SECRET_PATTERNS) {
    if (re.test(content)) {
      fail(`pre-commit: blocked staged file "${file}" — high-confidence secret detected.`);
    }
  }
}

function collect(predicate, prefix) {
  const files = [];
  for (const file of staged) {
    const n = norm(file);
    if (/\.tsx?$/i.test(n) && predicate(n)) {
      files.push(n.slice(prefix.length));
    }
  }
  return files;
}

const apiFiles = collect(
  (n) => n.startsWith('apps/api/src/') || n.startsWith('apps/api/test/'),
  'apps/api/',
);
const webFiles = collect(
  (n) => n.startsWith('apps/web/src/'),
  'apps/web/',
);

function runPnpm(filter, relPaths) {
  if (relPaths.length === 0) return true;
  const args = ['--filter', filter, 'exec', 'oxlint', ...relPaths];
  const r = spawnSync('pnpm', args, {
    shell: process.platform === 'win32',
    stdio: 'inherit',
  });
  if (r.error) {
    process.stderr.write(`pre-commit: failed to run pnpm: ${r.error.message}\n`);
    return false;
  }
  return r.status === 0;
}

if (!runPnpm('api', apiFiles)) {
  fail('pre-commit: oxlint failed for staged apps/api sources.');
}

if (!runPnpm('web', webFiles)) {
  fail('pre-commit: oxlint failed for staged apps/web sources.');
}

process.exit(0);
