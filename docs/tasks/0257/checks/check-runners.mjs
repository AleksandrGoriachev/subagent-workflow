#!/usr/bin/env node
/* 0257-C2: task-verify/task-red/task-regress создают каталог прогона criteria. */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const files = ['spec/scripts/task-verify.mjs', 'spec/scripts/task-red.mjs', 'spec/scripts/task-regress.mjs'];
let ok = true;
for (const file of files) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!text.includes('createRunTmp')) {
    console.error('НЕТ createRunTmp: ' + file);
    ok = false;
    continue;
  }
  if (!/from ['"]\.\/lib\/common\/run-tmp\.mjs['"]/.test(text)) {
    console.error('НЕТ импорта run-tmp: ' + file);
    ok = false;
  }
}
if (!ok) process.exit(1);
execFileSync(process.execPath, ['--check', ...files], { stdio: 'inherit' });
console.log('RUNNERS OK');
