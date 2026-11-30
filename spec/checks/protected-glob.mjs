#!/usr/bin/env node
/*
 * 0212: защищённый глоб в контракте не ломает задание, когда проект растёт.
 *
 * Письмо structure--17: контракт 0439 объявил protectedPaths: ["lib/**"]; замок запомнил
 * файлы на момент task-hash --write, а следующая задача добавила lib/exchange/local-box.js —
 * и замок принятой 0439 стал «защищённый файл появился», хотя файл появился ПОСЛЕ приёмки.
 * Новый файл под глобом — новый факт проекта, а не правка защищённого доказательства.
 * Фикстура использует src/**: lib/** в развёрнутом проекте защищён и коммитится только контрактом.
 *
 *   c1 — новый файл под защищённым глобом не нарушение: повторная приёмка говорит
 *        «задание уже принято», а не «защищённый файл появился»;
 *   c2 — изменённый защищённый файл по-прежнему отказ («изменён»);
 *   c3 — исчезнувший защищённый файл по-прежнему отказ («исчез»).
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

function run(cmd, args, cwd, env, timeout = 600000) {
  const result = spawnSyncPipeFree(cmd, args, { cwd, encoding: 'utf8', env: env || process.env, timeout });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}
function git(repo, args) { return run('git', ['-C', repo, ...args], repo); }
function nodeAt(repo, rel, args) {
  return run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', rel), ...args], repo, { ...process.env, DSH_SESSION_ID: 'protected-glob-fixture' });
}
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function commit(repo, message) {
  git(repo, ['add', '-A']);
  const c = git(repo, ['commit', '-q', '-m', message + ' [workflow-bypass: фикстура проверки]']);
  if (c.code !== 0) throw new Error('commit "' + message + '": ' + c.out.trim());
}

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-protected-glob-'));
const keys = repo + '-keys';
try {
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'glob@local']);
  git(repo, ['config', 'user.name', 'glob']);
  const init = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'init.mjs'), '--repo', repo, '--force', '--key-out', keys], PKG);
  if (init.code !== 0) throw new Error('init: ' + init.out.trim());
  git(repo, ['add', '.gitignore']);
  run('git', ['-C', repo, 'commit', '-q', '-m', 'init [workflow-bypass: фикстура проверки]'], repo);
  write(path.join(repo, 'src', 'a.js'), 'export const a = 1;\n');
  commit(repo, 'base src');

  const taskDir = path.join(repo, 'docs', 'tasks', '0001');
  const meta = {
    id: '0001', version: 1, title: 'фикстура защищённого глоба', risk: 'low', created: '2026-11-30',
    owner: 'fixture', executor: 'subagent:executor', acceptor: 'subagent:judge',
    issuedBy: { kind: 'agent', session: 'issuer', model: 'm' }, base: 'HEAD', criteria: 'criteria.json',
    allowedPaths: ['docs/**', 'docs/tasks/0001/**'],
    protectedPaths: ['src/**', 'docs/tasks/0001/task.md', 'docs/tasks/0001/criteria.json'],
    redAllowDirty: ['docs/tasks/0001/**'], hashExclude: [], decisions: [],
  };
  write(path.join(taskDir, 'task.md'), ['# Задание 0001', '', '<!-- TASK-META', JSON.stringify(meta, null, 2), '-->', '', '## Цель', '', 'Фикстура.', '', '<!-- CRITERIA:BEGIN -->', '## Критерии приёмки', '', '| ID | Проверка | Ожидание |', '| --- | --- | --- |', '| C1 | ok | exit 0 |', '<!-- CRITERIA:END -->', ''].join('\n'));
  const criteria = { task: '0001', setup: [], teardown: [], redExpect: { mustFail: [], mustPass: ['C1'], reasons: {}, noRed: { reason: 'фикстура PROTECTED-GLOB' } }, criteria: [{ id: 'C1', title: 'ok', command: 'node -e "process.exit(0)"', cwd: '.', covers: ['src/**'], timeoutMs: 60000, tags: ['fast'], expect: { exitCode: 0 } }] };
  write(path.join(taskDir, 'criteria.json'), JSON.stringify(criteria, null, 2) + '\n');
  commit(repo, 'task 0001: контракт');
  const hash = nodeAt(repo, 'task-hash.mjs', ['--task', 'docs/tasks/0001', '--write']);
  if (hash.code !== 0) throw new Error('hash: ' + hash.out.trim());
  const key = path.join(keys, 'agent-judge.key.pem');
  const accept = () => nodeAt(repo, 'task-accept.mjs', ['--task', 'docs/tasks/0001', '--acceptor', 'judge', '--key', key, '--key-id', 'agent-judge', '--allow-missing-red', '--note', 'фикстура: низкий риск']);
  const first = accept();
  if (first.code !== 0) throw new Error('первая приёмка: ' + first.out.trim().slice(-600));

  /* Артефакты приёмки — свой коммит финализации, иначе дрейф HEAD задевает каталог задания. */
  git(repo, ['add', 'docs/tasks/0001']);
  const metaCommit = git(repo, ['commit', '-q', '-m', 'task 0001: приёмка (metadata) [workflow-bypass: фикстура проверки]']);
  if (metaCommit.code !== 0) throw new Error('metadata-коммит: ' + metaCommit.out.trim());

  /* c1: новый файл под защищённым глобом — новый факт проекта. */
  write(path.join(repo, 'src', 'b.js'), 'export const b = 2;\n');
  commit(repo, 'задача 0002 добавила src/b.js');

  const again = accept();
  if (again.code === 0) fail('c1: повторная приёмка', 'exit=0 — должна назвать состояние');
  else {
    if (/защищённый файл появился/u.test(again.out)) fail('c1: новый файл под глобом не нарушение', again.out.trim().slice(-400));
    else if (!/уже принято/u.test(again.out)) fail('c1: отказ называет состояние «уже принято»', again.out.trim().slice(-400));
    else pass('c1: новый файл под защищённым глобом не ломает замок принятой задачи');
  }

  /* c2: изменённый защищённый файл — по-прежнему нарушение. */
  write(path.join(repo, 'src', 'a.js'), 'export const a = 42;\n');
  commit(repo, 'правка защищённого файла');
  const tampered = accept();
  if (tampered.code === 0) fail('c2: изменённый защищённый файл', 'exit=0');
  else if (!/защищённый файл изменён/u.test(tampered.out)) fail('c2: изменённый защищённый файл', tampered.out.trim().slice(-400));
  else pass('c2: изменённый защищённый файл по-прежнему отказ');

  /* c3: исчезнувший защищённый файл — по-прежнему нарушение. */
  fs.rmSync(path.join(repo, 'src', 'a.js'), { force: true });
  commit(repo, 'удаление защищённого файла');
  const gone = accept();
  if (gone.code === 0) fail('c3: исчезнувший защищённый файл', 'exit=0');
  else if (!/защищённый файл исчез/u.test(gone.out)) fail('c3: исчезнувший защищённый файл', gone.out.trim().slice(-400));
  else pass('c3: исчезнувший защищённый файл по-прежнему отказ');
} catch (error) {
  fail('фикстура', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(keys, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed > 0) { console.log(''); console.log('PROTECTED-GLOB FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('PROTECTED-GLOB OK');
