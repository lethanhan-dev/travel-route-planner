#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(0);
}

function main() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    return out({});
  }

  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return out({});
  }

  if (input?.terminationReason !== 'NO_TOOL_CALL' || input?.continuationActive === true) {
    return out({});
  }

  let repoDir;
  if (input?.cwd && fs.existsSync(input.cwd)) {
    const probe = spawnSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: input.cwd,
      encoding: 'utf8',
    });
    if (probe.status === 0 && probe.stdout.trim()) {
      repoDir = probe.stdout.trim();
    }
  }
  if (!repoDir) {
    repoDir = path.resolve(import.meta.dirname, '../..');
  }

  const status = spawnSync('git', ['status', '--porcelain'], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  const lines = (status.stdout || '').split(/\r?\n/).filter(Boolean);

  const changed = [];
  for (const line of lines) {
    const body = line.slice(3);
    let p = body;
    const arrow = body.indexOf(' -> ');
    if (arrow !== -1) {
      p = body.slice(arrow + 4);
    }
    p = p.replace(/^"|"$/g, '');
    changed.push(p);
  }

  const INTERESTING = /\.(ts|tsx|mts|cts)$|prisma\/schema\.prisma$/;
  const filtered = changed.filter((p) => INTERESTING.test(p));
  if (filtered.length === 0) {
    return out({});
  }

  const steps = [];
  if (filtered.some((p) => p.startsWith('packages/shared/'))) {
    steps.push({ name: 'shared build', args: ['--filter', '@travel-planner/shared', 'build'] });
  }
  steps.push({ name: 'typecheck', args: ['typecheck'] });
  steps.push({ name: 'lint', args: ['lint'] });

  for (const step of steps) {
    const r = spawnSync('pnpm', step.args, {
      cwd: repoDir,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    if (r.status !== 0) {
      const combined = `${r.stdout || ''}${r.stderr || ''}`;
      const tail = combined.slice(-1500);
      return out({
        decision: 'continue',
        reason: `Stop verification hook failed (${step.name}). Fix before finishing:\n${tail}`,
      });
    }
  }

  return out({});
}

main();
