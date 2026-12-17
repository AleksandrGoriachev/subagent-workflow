#!/usr/bin/env node
/* 0257-C3: tools/check-tests.mjs создаёт каталог прогона и чистит его. */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const file = 'tools/check-tests.mjs';
const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
if (!text.includes("createRunTmp('wf-check-tests-')")) {
  console.error('НЕТ createRunTmp: ' + file);
  process.exit(1);
}
if (!text.includes("from '../spec/scripts/lib/common/run-tmp.mjs'")) {
  console.error('НЕТ импорта run-tmp: ' + file);
  process.exit(1);
}
execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
console.log('CHECK-TESTS OK');
