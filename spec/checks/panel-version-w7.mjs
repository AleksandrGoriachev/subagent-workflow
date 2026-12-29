#!/usr/bin/env node
/*
 * 0283 (2.8.34): W7-обёртка над panel-version.
 *
 * Запускает c1/c2/c3 в одном штатном шаге, чтобы c3 (негативный контроль
 * копии с расхождением версий) не оставался вне selftest/CI. Сам c3 обязан
 * падать на базе (copyPanelFiles без plugin/lib/state) и проходить после
 * исправления копии.
 *
 * Вне пакета — SKIP.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec'))) {
  console.log('SKIP: panel-version-w7 относится к пакету, а не к развёрнутой копии');
  process.exit(0);
}

const CHECK = path.join(HERE, 'panel-version.mjs');
const modes = ['c1', 'c2', 'c3'];
for (const mode of modes) {
  const result = spawnSyncPipeFree(process.execPath, [CHECK, mode], {
    encoding: 'utf8',
    timeout: 120000,
  });
  const out = String(result.stdout || '') + String(result.stderr || '');
  if (result.status !== 0 || !out.includes('PANEL OK ' + mode)) {
    console.log('PANEL-VERSION-W7 FAIL ' + mode + ': ' + out.trim().slice(-800));
    process.exit(1);
  }
  console.log('PANEL OK ' + mode);
}
console.log('PANEL-VERSION-W7 OK');
