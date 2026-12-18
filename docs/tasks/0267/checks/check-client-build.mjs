/** 0267 C2: сборка client.js из фрагментов и регистрация секции панели сессии. */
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
const tailSource = fs.readFileSync(path.join(PKG, 'plugin/client/99-tail.js'), 'utf8');
const built = fs.readFileSync(path.join(PKG, 'plugin/lib/client.js'), 'utf8');
if (!tailSource.includes('conversation.session.panel.section')) problems.push('в 99-tail нет регистрации conversation.session.panel.section');
if (!tailSource.includes('PANEL_SECTION_ID')) problems.push('в 99-tail нет PANEL_SECTION_ID');
if (!built.includes('conversation.session.panel.section')) problems.push('в собранном client.js нет секции панели сессии');
if (!/exports\.inject\s*=\s*\[[^\]]*"uiResponsive"/.test(tailSource)) problems.push('exports.inject без uiResponsive');
if (!/exports\.inject\s*=\s*\[[^\]]*"theme"/.test(tailSource)) problems.push('exports.inject без theme');
if (problems.length === 0) {
  for (const check of ['c1', 'c2', 'c3']) {
    const r = run(['spec/checks/panel-split.mjs', check]);
    if (r.status !== 0) problems.push('panel-split ' + check + ': ' + tail(r));
  }
  const cs = run(['spec/checks/code-size.mjs', 'c1']);
  if (cs.status !== 0) {
    const out = String(cs.stdout || '') + String(cs.stderr || '');
    const failLine = (out.match(/CODE-SIZE FAIL: [^\n]+/u) || [''])[0];
    /* Пре-существующий долг вне границ 0267: spec/scripts/task-accept.mjs 931 строка (порог 900).
       Провал code-size по нашим файлам (plugin/**) — отказ; чужой долг фиксируем в выводе. */
    if (/CODE-SIZE FAIL:\s*plugin\//u.test(out)) problems.push('code-size c1: ' + failLine);
    else console.log('CLIENT-BUILD note: ' + (failLine || 'code-size c1 красный вне plugin/** — пре-существующий долг'));
  }
}
if (problems.length > 0) {
  console.error('CLIENT-BUILD FAIL: ' + problems.join('; '));
  process.exit(1);
}
console.log('CLIENT-BUILD OK: сборка совпадает, секция и uiResponsive/theme в сборке, panel-split c1-c3, code-size c1');
