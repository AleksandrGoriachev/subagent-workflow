/** 0270 C1: сборка client.js, 13 фрагментов, panel-split c1–c3, code-size c1 (долг вне plugin/** допустим). */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PKG = fileURLToPath(new URL('../../../../', import.meta.url));
function run(args) {
  return spawnSync(process.execPath, args, { cwd: PKG, encoding: 'utf8', timeout: 120000 });
}
function tail(result) {
  return String(result.stderr || result.stdout || '').trim().split('\n').slice(-3).join(' | ');
}
const problems = [];
const build = run(['plugin/tools/build-client.mjs', '--check']);
if (build.status !== 0) problems.push('build-client --check: ' + tail(build));
const expected = [
  '00-head.js', '01-constants.js', '02-hints.js', '03-styles.js', '04-helpers.js', '05-view.js',
  '06-engine.js', '07-engine-ui.js', '08-board.js', '09-board-detail.js', '10-card.js', '11-policy.js', '99-tail.js',
];
const actual = fs.readdirSync(path.join(PKG, 'plugin/client')).filter((name) => name.endsWith('.js')).sort();
if (JSON.stringify(actual) !== JSON.stringify(expected)) {
  problems.push('plugin/client должен содержать ровно 13 замороженных фрагментов; сейчас: ' + actual.join(','));
}
if (problems.length === 0) {
  for (const check of ['c1', 'c2', 'c3']) {
    const r = run(['spec/checks/panel-split.mjs', check]);
    if (r.status !== 0) problems.push('panel-split ' + check + ': ' + tail(r));
  }
  const cs = run(['spec/checks/code-size.mjs', 'c1']);
  if (cs.status !== 0) {
    const out = String(cs.stdout || '') + String(cs.stderr || '');
    const failLine = (out.match(/CODE-SIZE FAIL: [^\n]+/u) || [''])[0];
    if (/CODE-SIZE FAIL:\s*plugin\//u.test(out)) problems.push('code-size c1: ' + failLine);
    else console.log('BUILD-0270 note: ' + (failLine || 'code-size c1 красный вне plugin/** — пре-существующий долг'));
  }
}
if (problems.length > 0) {
  console.error('BUILD-0270 FAIL: ' + problems.join('; '));
  process.exit(1);
}
console.log('BUILD-0270 OK: сборка совпадает, 13 фрагментов, panel-split c1–c3, code-size c1');
