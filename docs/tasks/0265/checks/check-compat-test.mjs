/** 0265 C1: compat.test.mjs ожидает актуальный engines.dsh (0.3.0) и весь файл зелёный. */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const testFile = new URL('../../../../plugin/test/compat.test.mjs', import.meta.url);
const text = fs.readFileSync(testFile, 'utf8');
if (!text.includes("assert.equal(manifest.engines.dsh, '>=0.2.2-rc.5 <0.4.0')")) {
  console.error('COMPAT-TEST FAIL: engines.dsh ожидание в тесте устарело (не >=0.2.2-rc.5 <0.4.0)');
  process.exit(1);
}
const run = spawnSync(process.execPath, ['--test', new URL('../../../../plugin/test/compat.test.mjs', import.meta.url).pathname], {
  cwd: new URL('../../../..', import.meta.url).pathname,
  encoding: 'utf8',
  timeout: 90000,
});
if (run.status !== 0) {
  console.error('COMPAT-TEST FAIL: node --test exit=' + run.status + ' ' + String(run.stdout || run.stderr || '').trim().split('\n').slice(-3).join(' | '));
  process.exit(1);
}
console.log('COMPAT-TEST OK: engines.dsh ожидание актуально, тест зелёный');
