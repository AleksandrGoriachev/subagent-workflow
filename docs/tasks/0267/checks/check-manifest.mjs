/** 0267 C1: манифест панели 0.9.43, engines.dsh >=0.3.0-rc.3 <0.4.0, PLUGIN_VERSION, compat.test. */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PKG = fileURLToPath(new URL('../../../../', import.meta.url));
const pkg = JSON.parse(fs.readFileSync(PKG + 'plugin/package.json', 'utf8'));
const compat = fs.readFileSync(PKG + 'plugin/lib/compat.js', 'utf8');
const test = fs.readFileSync(PKG + 'plugin/test/compat.test.mjs', 'utf8');
const problems = [];
if (pkg.version !== '0.9.43') problems.push('plugin/package.json version=' + String(pkg.version));
if (!pkg.engines || pkg.engines.dsh !== '>=0.3.0-rc.3 <0.4.0') {
  problems.push('engines.dsh=' + JSON.stringify(pkg.engines && pkg.engines.dsh));
}
if (!compat.includes("export const PLUGIN_VERSION = '0.9.43'")) problems.push('PLUGIN_VERSION не 0.9.43');
if (!test.includes("assert.equal(manifest.engines.dsh, '>=0.3.0-rc.3 <0.4.0')")) {
  problems.push('compat.test ожидает не >=0.3.0-rc.3 <0.4.0');
}
if (problems.length > 0) {
  console.error('MANIFEST FAIL: ' + problems.join('; '));
  process.exit(1);
}
const run = spawnSync(process.execPath, ['--test', 'plugin/test/compat.test.mjs'], { cwd: PKG, encoding: 'utf8', timeout: 90000 });
if (run.status !== 0) {
  console.error('MANIFEST FAIL: compat.test exit=' + run.status + ' ' + String(run.stdout || run.stderr || '').trim().split('\n').slice(-3).join(' | '));
  process.exit(1);
}
console.log('MANIFEST OK: 0.9.43, engines.dsh >=0.3.0-rc.3 <0.4.0, compat.test зелёный');
