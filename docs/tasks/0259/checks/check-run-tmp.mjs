#!/usr/bin/env node
/* 0259-C1: run-tmp.mjs — один каталог прогона, TMPDIR/TEMP/TMP детям, чистка.
   Важно: базовый os.tmpdir() снимается ДО createRunTmp — сам хелпер переводит
   TMPDIR на каталог прогона (0258: проверка читала os.tmpdir() после вызова и
   спорила сама с собой). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const baseTmpdir = os.tmpdir();
let mod = null;
try {
  mod = await import(new URL('../../../../spec/scripts/lib/common/run-tmp.mjs', import.meta.url).href);
} catch (error) {
  console.error('RUN-TMP НЕ НАЙДЕН: ' + (error && error.message ? error.message : error));
  process.exit(1);
}
if (!mod || typeof mod.createRunTmp !== 'function') {
  console.error('RUN-TMP: нет экспорта createRunTmp');
  process.exit(1);
}
const created = mod.createRunTmp('wf-task-check-');
const dir = created && created.dir;
if (typeof dir !== 'string' || !fs.existsSync(dir)) {
  console.error('RUN-TMP: каталог прогона не создан');
  process.exit(1);
}
if (!dir.startsWith(path.join(baseTmpdir, 'wf-task-check-'))) {
  console.error('RUN-TMP: каталог прогона не в os.tmpdir(): ' + dir + ' (основа ' + baseTmpdir + ')');
  process.exit(1);
}
const raw = execFileSync(process.execPath, ['-e',
  'const os=require("node:os"),fs=require("node:fs"),path=require("node:path");'
  + 'const p=fs.mkdtempSync(path.join(os.tmpdir(),"probe-"));'
  + 'console.log(JSON.stringify({tmp:os.tmpdir(),probe:p}));'
], { encoding: 'utf8' });
const info = JSON.parse(String(raw).trim());
if (path.resolve(info.tmp) !== path.resolve(dir)) {
  console.error('RUN-TMP: TMPDIR детей не каталог прогона: ' + info.tmp);
  process.exit(1);
}
if (!String(info.probe).startsWith(dir)) {
  console.error('RUN-TMP: mkdtemp ребёнка вне каталога прогона: ' + info.probe);
  process.exit(1);
}
if (typeof created.cleanup === 'function') created.cleanup();
if (fs.existsSync(dir)) {
  console.error('RUN-TMP: каталог не убран после cleanup');
  process.exit(1);
}
console.log('RUN-TMP OK');
