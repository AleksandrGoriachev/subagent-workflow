#!/usr/bin/env node
/*
 * 0216 (письмо structure--19): критерий executor-launched.
 *
 * Слово контракта («executor: subagent:worker») доказательством не считается:
 * task-verify исполнения пишет executor-run.json (сессия, узел, источник), приёмка
 * читает его и решает по политике проекта executor.policy = off | warn | fail
 * (по умолчанию warn). Провал — недоказуемый запуск, исполнение сессией
 * постановщика или расхождение с объявленным узлом.
 *
 *   c1 — матрица решения (чистые функции): нет записи, warn/fail/off, чужой узел,
 *        сессия постановщика, запись без узла;
 *   c2 — сквозной сценарий: verify с чужой сессией даёт запись и приёмка проходит
 *        при fail; verify сессией постановщика — отказ с названной причиной.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function commit(repo, message) {
  git(repo, ['add', '-A']);
  const c = git(repo, ['commit', '-q', '-m', message + ' [workflow-bypass: фикстура проверки]']);
  if (c.code !== 0) throw new Error('commit "' + message + '": ' + c.out.trim());
}

const mod = await import(pathToFileURL(path.join(PKG, 'spec', 'scripts', 'lib', 'executor-run.mjs')).href);
const meta = { id: '0001', executor: 'subagent:executor' };
const record = { issuedBy: { session: 'issuer-session' } };

/* c1: матрица решения. */
if (typeof mod.evaluateExecutorRun !== 'function') fail('c1', 'evaluateExecutorRun не экспортируется');
else {
  const none = mod.evaluateExecutorRun(null, { meta, record, policy: 'warn' });
  if (none.level !== 'warn' || none.problems.length === 0) fail('c1', 'без записи при warn нет предупреждения: ' + JSON.stringify(none));
  const noneFail = mod.evaluateExecutorRun(null, { meta, record, policy: 'fail' });
  if (noneFail.level !== 'fail' || noneFail.problems.length === 0) fail('c1', 'без записи при fail нет отказа');
  const off = mod.evaluateExecutorRun(null, { meta, record, policy: 'off' });
  if (off.problems.length !== 0) fail('c1', 'off не молчит: ' + JSON.stringify(off.problems));
  const ok = mod.evaluateExecutorRun({ session: 'executor-session', node: 'executor', source: 'env', at: 'x' }, { meta, record, policy: 'fail' });
  if (ok.problems.length !== 0) fail('c1', 'законная запись отклонена: ' + JSON.stringify(ok.problems));
  const otherNode = mod.evaluateExecutorRun({ session: 'executor-session', node: 'worker', source: 'env', at: 'x' }, { meta, record, policy: 'fail' });
  if (otherNode.problems.length === 0) fail('c1', 'расхождение узла не поймано');
  const self = mod.evaluateExecutorRun({ session: 'issuer-session', node: 'executor', source: 'env', at: 'x' }, { meta, record, policy: 'fail' });
  if (self.problems.length === 0) fail('c1', 'исполнение постановщиком не поймано');
  if (failed === 0) pass('c1: решение по записи — отсутствие, узел, постановщик, off');
}

/* c2: сквозной сценарий на фикстуре с политикой fail. */
const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-executor-run-'));
const keys = repo + '-keys';
try {
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'executor@local']);
  git(repo, ['config', 'user.name', 'executor']);
  const init = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'init.mjs'), '--repo', repo, '--force', '--key-out', keys], PKG);
  if (init.code !== 0) throw new Error('init: ' + init.out.trim());
  git(repo, ['add', '.gitignore']);
  run('git', ['-C', repo, 'commit', '-q', '-m', 'init [workflow-bypass: фикстура проверки]'], repo);
  write(path.join(repo, 'src', 'value.txt'), 'ok\n');
  commit(repo, 'base src');
  /* Политика проекта: fail — чтобы отличие от warn было видно в решении. */
  const cfgFile = path.join(repo, 'docs', 'subagent-workflow', 'workflow.config.json');
  const cfg = readJson(cfgFile);
  cfg.executor = { policy: 'fail' };
  write(cfgFile, JSON.stringify(cfg, null, 2) + '\n');

  const addTask = (id) => {
    const dir = path.join(repo, 'docs', 'tasks', id);
    const m = {
      id, version: 1, title: 'фикстура ' + id, risk: 'low', created: '2026-11-30',
      owner: 'fixture', executor: 'subagent:executor', acceptor: 'subagent:judge',
      issuedBy: { kind: 'agent', session: 'issuer-session', model: 'model-x' },
      base: 'HEAD', criteria: 'criteria.json',
      allowedPaths: ['src/**', 'docs/tasks/' + id + '/**'],
      protectedPaths: ['docs/tasks/' + id + '/task.md', 'docs/tasks/' + id + '/criteria.json'],
      redAllowDirty: ['docs/tasks/' + id + '/**'], hashExclude: [], decisions: [],
    };
    write(path.join(dir, 'task.md'), ['# Задание ' + id, '', '<!-- TASK-META', JSON.stringify(m, null, 2), '-->', '', '## Цель', '', 'Фикстура.', '', '<!-- CRITERIA:BEGIN -->', '## Критерии приёмки', '', '| ID | Проверка | Ожидание |', '| --- | --- | --- |', '| C1 | ok | exit 0 |', '<!-- CRITERIA:END -->', ''].join('\n'));
    const c = { task: id, setup: [], teardown: [], redExpect: { mustFail: [], mustPass: ['C1'], reasons: {}, noRed: { reason: 'фикстура EXECUTOR-RUN' } }, criteria: [{ id: 'C1', title: 'ok', command: 'node -e "process.exit(0)"', cwd: '.', covers: ['src/**'], timeoutMs: 60000, tags: ['fast'], expect: { exitCode: 0 } }] };
    write(path.join(dir, 'criteria.json'), JSON.stringify(c, null, 2) + '\n');
    commit(repo, 'task ' + id + ': контракт');
    const hash = run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', 'task-hash.mjs'), '--task', 'docs/tasks/' + id, '--write'], repo, process.env, 600000);
    if (hash.code !== 0) throw new Error('hash ' + id + ': ' + hash.out.trim());
  };
  /*
   * 0217: проверка может быть запущена ИЗ свежего прогона приёмки (task-accept ->
   * task-verify с TASK_ACCEPT_RUN=accept). Если это окружение протечь в фикстуру,
   * её verify сочтёт себя приёмщиком и не запишет исполнительскую запись — 0216
   * падал у судьи именно так. Чистим маркеры вложенной приёмки.
   */
  const cleanEnv = (extra) => {
    const env = { ...process.env, ...extra };
    delete env.TASK_ACCEPT_RUN;
    delete env.TASK_ACCEPT_NONCE;
    return env;
  };
  const verifyAs = (id, session) => run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', 'task-verify.mjs'), '--task', 'docs/tasks/' + id, '--allow-missing-red'], repo, cleanEnv({ DSH_SESSION_ID: session, WF_ACTOR_NODE: 'executor' }), 600000);
  const acceptAs = (id, session) => run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', 'task-accept.mjs'), '--task', 'docs/tasks/' + id, '--acceptor', 'judge', '--key', path.join(keys, 'agent-judge.key.pem'), '--key-id', 'agent-judge', '--allow-missing-red', '--note', 'фикстура: низкий риск'], repo, cleanEnv({ DSH_SESSION_ID: session, WF_ACTOR_NODE: 'executor' }), 600000);

  addTask('0001');
  const v1 = verifyAs('0001', 'executor-session');
  if (v1.code !== 0) throw new Error('verify 0001: ' + v1.out.trim().slice(-500));
  const runFile = path.join(repo, 'docs', 'tasks', '0001', 'executor-run.json');
  if (!fs.existsSync(runFile)) fail('c2: verify пишет исполнительскую запись', 'нет executor-run.json');
  const a1 = acceptAs('0001', 'judge-session');
  if (a1.code !== 0) fail('c2: чужая сессия исполнителя принимается при fail', a1.out.trim().slice(-600));
  else {
    const rec = readJson(path.join(repo, 'docs', 'tasks', '0001', 'acceptance.json'));
    const block = rec && rec.executorRun;
    if (!block || String(block.session) !== 'executor-session') fail('c2: запись несёт сессию исполнителя', JSON.stringify(block));
    else pass('c2: чужая сессия исполнителя принята, запись executorRun в acceptance.json');
  }

  addTask('0002');
  const v2 = verifyAs('0002', 'issuer-session');
  if (v2.code !== 0) throw new Error('verify 0002: ' + v2.out.trim().slice(-500));
  const a2 = acceptAs('0002', 'judge-session');
  if (a2.code === 0) fail('c2: исполнение постановщиком отклонено при fail', 'exit=0');
  else if (!/постановщика/u.test(a2.out)) fail('c2: отказ называет сессию постановщика', a2.out.trim().slice(-600));
  else pass('c2: исполнение сессией постановщика — отказ с названной причиной');
} catch (error) {
  fail('фикстура', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(keys, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed > 0) { console.log(''); console.log('EXECUTOR-RUN FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('EXECUTOR-RUN OK');
