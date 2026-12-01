#!/usr/bin/env node
/*
 * 0229: сообщение коммита берётся из commit-msg, а не из COMMIT_EDITMSG.
 *
 * Дефект, пойманый живым прогоном 0228: pre-commit читал .git/COMMIT_EDITMSG, но
 * git пишет туда сообщение ПОСЛЕ pre-commit; в файле лежало сообщение ПРЕДЫДУЩЕГО
 * коммита (с меткой workflow-bypass), поэтому прямой коммит без метки проходил.
 * Хук, который всё пропускает, хуже отсутствующего.
 *
 *   c1 — есть .githooks/commit-msg, зовёт task-guard --staged и передаёт "$1";
 *   c2 — поведение: непокрытый путь без метки — отказ, с меткой — допуск;
 *   c3 — стенд: прямой коммит без метки отклоняется, с меткой — создаётся;
 *   c4 — pre-commit больше не решает покрытие по устаревшему сообщению
 *        (его либо нет, либо он не зовёт task-guard).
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

const hookFile = path.join(PKG, '.githooks', 'commit-msg');
if (!fs.existsSync(hookFile)) fail('c1: есть .githooks/commit-msg', 'нет файла');
else {
  const text = fs.readFileSync(hookFile, 'utf8');
  if (!/task-guard\.mjs/u.test(text) || !/--staged/u.test(text)) fail('c1: commit-msg зовёт task-guard --staged', text.trim().slice(0, 160));
  else if (!/\$1/u.test(text) && !/"\$@"/u.test(text)) fail('c1: commit-msg передаёт файл сообщения', text.trim().slice(0, 160));
  else pass('c1: .githooks/commit-msg зовёт task-guard --staged с файлом сообщения');
}

/* c2: поведение хука как программы: файл сообщения — аргумент. */
const probe = path.join(PKG, 'hook-probe.txt');
const msgNo = path.join(PKG, '.tmp', 'msg-no.txt');
const msgYes = path.join(PKG, '.tmp', 'msg-yes.txt');
try {
  fs.mkdirSync(path.join(PKG, '.tmp'), { recursive: true });
  fs.writeFileSync(msgNo, 'probe: uncovered\n');
  fs.writeFileSync(msgYes, 'probe [workflow-bypass: фикстура проверки хука]\n');
  fs.writeFileSync(probe, 'probe\n');
  run('git', ['add', '-f', 'hook-probe.txt'], PKG);
  const sh = process.platform === 'win32' ? 'sh' : './.githooks/commit-msg';
  const deny = process.platform === 'win32'
    ? run('sh', ['.githooks/commit-msg', '.tmp/msg-no.txt'], PKG)
    : run(sh, [], PKG);
  if (deny.code === 0) fail('c2: без метки — отказ', 'exit=0');
  else pass('c2: непокрытый путь без метки — отказ');
  const allow = process.platform === 'win32' ? run('sh', ['.githooks/commit-msg', '.tmp/msg-yes.txt'], PKG) : run(sh, [], PKG);
  if (allow.code !== 0) fail('c2: с меткой — допуск', allow.out.trim().slice(-300));
  else pass('c2: с меткой обхода — допуск');
} finally {
  try { run('git', ['reset', '-q', 'HEAD', '--', 'hook-probe.txt'], PKG); } catch { /* ignore */ }
  for (const f of [probe, msgNo, msgYes]) { try { fs.rmSync(f, { force: true }); } catch { /* ignore */ } }
}

/* c3: стенд — прямой коммит без метки отклоняется, с меткой создаётся. */
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-hook-msg-'));
try {
  run('git', ['init', '-q'], sandbox);
  run('git', ['config', 'user.email', 'hook@local'], sandbox);
  run('git', ['config', 'user.name', 'hook'], sandbox);
  fs.mkdirSync(path.join(sandbox, 'docs', 'subagent-workflow'), { recursive: true });
  fs.copyFileSync(path.join(PKG, 'docs', 'subagent-workflow', 'workflow.config.json'), path.join(sandbox, 'docs', 'subagent-workflow', 'workflow.config.json'));
  fs.mkdirSync(path.join(sandbox, 'spec', 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(PKG, 'spec', 'scripts', 'task-guard.mjs'), path.join(sandbox, 'spec', 'scripts', 'task-guard.mjs'));
  fs.cpSync(path.join(PKG, 'spec', 'scripts', 'lib'), path.join(sandbox, 'spec', 'scripts', 'lib'), { recursive: true });
  fs.cpSync(path.join(PKG, '.githooks'), path.join(sandbox, '.githooks'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, 'probe.txt'), 'probe\n');
  /* Стейдим только пробник: lib/** и config — рабочая обвязка стенда, а не изменение.
   * Иначе метка обхода наталкивается на защищённые пути и коммит с меткой отвергается. */
  run('git', ['add', 'probe.txt'], sandbox);
  run('git', ['config', 'core.hooksPath', '.githooks'], sandbox);
  const blocked = run('git', ['commit', '-q', '-m', 'probe: direct commit'], sandbox);
  if (blocked.code === 0) fail('c3: прямой коммит без метки отклоняется', 'коммит создан');
  else pass('c3: прямой коммит без метки отклоняется');
  const allowed = run('git', ['commit', '-q', '-m', 'probe [workflow-bypass: фикстура проверки хука]'], sandbox);
  if (allowed.code !== 0) fail('c3: коммит с меткой создаётся', allowed.out.trim().slice(-300));
  else pass('c3: коммит с меткой создаётся');
} catch (error) {
  fail('фикстура c3', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
}

/* c4: pre-commit не решает покрытие по устаревшему сообщению. */
const pre = path.join(PKG, '.githooks', 'pre-commit');
if (fs.existsSync(pre) && /task-guard\.mjs/u.test(fs.readFileSync(pre, 'utf8')) && /COMMIT_EDITMSG/u.test(fs.readFileSync(pre, 'utf8'))) {
  fail('c4: pre-commit не читает COMMIT_EDITMSG', 'старый хук на месте');
} else pass('c4: pre-commit не решает покрытие по устаревшему сообщению');

if (failed > 0) { console.log(''); console.log('COMMIT-MSG FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('COMMIT-MSG OK');
