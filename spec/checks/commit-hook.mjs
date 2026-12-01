#!/usr/bin/env node
/*
 * 0228: покрытие проверяется и при прямом коммите, а не только через commit.ps1.
 *
 * Дефект, найденный при снятии базовой линии 0451: в репозитории пакета нет ни
 * одной активной проверки на коммит (в .git/hooks только *.sample, core.hooksPath
 * не задан), поэтому прямой git commit проходит молча — правило «коммит только
 * через commit.ps1» держится дисциплиной.
 *
 * Здесь проверяется:
 *   c1 — есть .githooks/pre-commit и он зовёт task-guard --staged;
 *   c2 — commit.ps1 выставляет core.hooksPath на .githooks (иначе хук не работает);
 *   c3 — поведение: непокрытый путь стейджится и guard --staged даёт отказ,
 *        метка обхода допускает, файл снимается со стейджа и удаляется;
 *   c4 — стенд: после установки хука прямой коммит в копии репозитория отклоняется
 *        (git commit без метки не создаёт коммит).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'SPEC.md'))) {
  console.log('SKIP: проверка относится к пакету (spec/checks), а не к развёрнутой копии');
  process.exit(0);
}

let failed = 0;
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => { failed += 1; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); };
function run(cmd, args, cwd, env, timeout = 300000) {
  const result = spawnSyncPipeFree(cmd, args, { cwd, encoding: 'utf8', env: env || process.env, timeout });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

const hookFile = path.join(PKG, '.githooks', 'pre-commit');
if (!fs.existsSync(hookFile)) fail('c1: есть .githooks/pre-commit', 'нет файла');
else {
  const text = fs.readFileSync(hookFile, 'utf8');
  if (!/task-guard\.mjs/u.test(text) || !/--staged/u.test(text)) fail('c1: хук зовёт task-guard --staged', text.trim().slice(0, 160));
  else pass('c1: .githooks/pre-commit зовёт task-guard --staged');
}

const wrapper = path.join(PKG, 'tools', 'commit.ps1');
const wrapperText = fs.existsSync(wrapper) ? fs.readFileSync(wrapper, 'utf8') : '';
if (!/core\.hooksPath/u.test(wrapperText) || !/\.githooks/u.test(wrapperText)) fail('c2: commit.ps1 ставит core.hooksPath=.githooks', 'в обёртке нет установки');
else pass('c2: commit.ps1 ставит core.hooksPath=.githooks');

/* c3: поведение guard на непокрытом пути (в рабочем дереве пакета). */
const probe = path.join(PKG, 'guard-probe.txt');
try {
  fs.writeFileSync(probe, 'probe\n');
  run('git', ['add', '-f', 'guard-probe.txt'], PKG);
  const deny = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'task-guard.mjs'), '--repo', '.', '--staged', '--message', 'probe: uncovered'], PKG);
  if (deny.code === 0) fail('c3: непокрытый путь отклоняется', 'exit=0');
  else if (!/guard-probe\.txt/u.test(deny.out)) fail('c3: отказ называет путь', deny.out.trim().slice(-300));
  else pass('c3: непокрытый путь отклоняется и назван');
  const allow = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'task-guard.mjs'), '--repo', '.', '--staged', '--message', 'probe [workflow-bypass: фикстура проверки хука]'], PKG);
  if (allow.code !== 0) fail('c3: метка обхода допускает', allow.out.trim().slice(-300));
  else pass('c3: метка обхода допускает непокрытый путь');
} finally {
  try { run('git', ['reset', '-q', 'HEAD', '--', 'guard-probe.txt'], PKG); } catch { /* ignore */ }
  try { fs.rmSync(probe, { force: true }); } catch { /* ignore */ }
}

/* c4: стенд — в копии репозитория прямой коммит отклоняется хуком. */
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-hook-'));
try {
  const init = run('git', ['init', '-q'], sandbox);
  if (init.code !== 0) throw new Error('git init: ' + init.out.trim());
  run('git', ['config', 'user.email', 'hook@local'], sandbox);
  run('git', ['config', 'user.name', 'hook'], sandbox);
  fs.mkdirSync(path.join(sandbox, 'docs', 'subagent-workflow'), { recursive: true });
  fs.copyFileSync(path.join(PKG, 'docs', 'subagent-workflow', 'workflow.config.json'), path.join(sandbox, 'docs', 'subagent-workflow', 'workflow.config.json'));
  fs.mkdirSync(path.join(sandbox, 'spec', 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(PKG, 'spec', 'scripts', 'task-guard.mjs'), path.join(sandbox, 'spec', 'scripts', 'task-guard.mjs'));
  fs.cpSync(path.join(PKG, 'spec', 'scripts', 'lib'), path.join(sandbox, 'spec', 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(PKG, '.githooks'), path.join(sandbox, '.githooks'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, 'probe.txt'), 'probe\n');
  run('git', ['add', '-A'], sandbox);
  run('git', ['config', 'core.hooksPath', '.githooks'], sandbox);
  const direct = run('git', ['commit', '-q', '-m', 'probe: direct commit'], sandbox);
  if (direct.code === 0) fail('c4: прямой коммит отклоняется хуком', 'коммит создан');
  else pass('c4: прямой коммит отклоняется хуком');
} catch (error) {
  fail('фикстура c4', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed > 0) { console.log(''); console.log('COMMIT-HOOK FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('COMMIT-HOOK OK');
