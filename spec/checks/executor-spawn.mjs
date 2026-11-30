#!/usr/bin/env node
/*
 * 0221: исполнитель доказывается ЗАПИСЬЮ СПАВНА, а не сессией того, кто запустил verify.
 *
 * Дефект 2.8.7 (structure--22): executor-run.json писал task-verify, то есть окружение
 * координатора; при executor.policy=fail каждое честное задание отвергалось как
 * «исполнено постановщиком». Теперь:
 *   - task-spawn пишет docs/tasks/<id>/executor-spawn.json из ОТВЕТА ХОСТА (childId, node)
 *     и, если журнал прогонов доступен, сразу сверяет childId в нём;
 *   - приёмка требует запись спавна, совпадение узла с объявленным и childId != сессия verify;
 *   - недоступный журнал — note, а не отказ (не повторяем A2 с другой стороны).
 *
 *   c1 — task-spawn пишет запись (childId, node) и она читается приёмкой при fail;
 *   c2 — без записи спавна fail отказывает и называет task-spawn;
 *   c3 — childId, совпадающий с сессией verify (постановщик), — отказ с причиной;
 *   c4 — узел не совпадает с объявленным — отказ;
 *   c5 — журнал: известный childId — exit 0, неизвестный — exit 1; журнала нет — note, не отказ;
 *   c6 — warn без записи спавна — приёмка проходит с предупреждением.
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
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function commit(repo, message) {
  git(repo, ['add', '-A']);
  const c = git(repo, ['commit', '-q', '-m', message + ' [workflow-bypass: фикстура проверки]']);
  if (c.code !== 0) throw new Error('commit "' + message + '": ' + c.out.trim());
}

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-executor-spawn-'));
const keys = repo + '-keys';
const journal = path.join(repo, '..', path.basename(repo) + '-runs.json');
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

  const cfgFile = path.join(repo, 'docs', 'subagent-workflow', 'workflow.config.json');
  const setPolicy = (policy) => {
    const cfg = readJson(cfgFile);
    cfg.executor = { ...(cfg.executor || {}), policy };
    write(cfgFile, JSON.stringify(cfg, null, 2) + '\n');
  };
  setPolicy('fail');

  /* Журнал знает все детские сессии фикстуры: иначе c3 (childId = сессия verify) и c4
   * (чужой узел) отсекались бы самим журналом, не доходя до решения приёмки. */
  write(journal, JSON.stringify({
    root: repo,
    entries: [
      { node: 'executor', childId: 'child-1', state: 'done', since: Date.now() - 3000 },
      { node: 'executor', childId: 'session-verify', state: 'done', since: Date.now() - 2000 },
      { node: 'worker', childId: 'child-worker', state: 'done', since: Date.now() - 1000 },
    ],
  }, null, 2) + '\n');

  const addTask = (id, executor = 'subagent:executor') => {
    const dir = path.join(repo, 'docs', 'tasks', id);
    const m = {
      id, version: 1, title: 'фикстура ' + id, risk: 'low', created: '2026-11-30',
      owner: 'fixture', executor, acceptor: 'subagent:judge',
      issuedBy: { kind: 'agent', session: 'issuer-session', model: 'model-x' },
      base: 'HEAD', criteria: 'criteria.json',
      allowedPaths: ['src/**', 'docs/tasks/' + id + '/**'],
      protectedPaths: ['docs/tasks/' + id + '/task.md', 'docs/tasks/' + id + '/criteria.json'],
      redAllowDirty: ['docs/tasks/' + id + '/**'], hashExclude: [], decisions: [],
    };
    write(path.join(dir, 'task.md'), ['# Задание ' + id, '', '<!-- TASK-META', JSON.stringify(m, null, 2), '-->', '', '## Цель', '', 'Фикстура.', '', '<!-- CRITERIA:BEGIN -->', '## Критерии приёмки', '', '| ID | Проверка | Ожидание |', '| --- | --- | --- |', '| C1 | ok | exit 0 |', '<!-- CRITERIA:END -->', ''].join('\n'));
    const c = { task: id, setup: [], teardown: [], redExpect: { mustFail: [], mustPass: ['C1'], reasons: {}, noRed: { reason: 'фикстура EXECUTOR-SPAWN' } }, criteria: [{ id: 'C1', title: 'ok', command: 'node -e "process.exit(0)"', cwd: '.', covers: ['src/**'], timeoutMs: 60000, tags: ['fast'], expect: { exitCode: 0 } }] };
    write(path.join(dir, 'criteria.json'), JSON.stringify(c, null, 2) + '\n');
    commit(repo, 'task ' + id + ': контракт');
    const hash = run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', 'task-hash.mjs'), '--task', 'docs/tasks/' + id, '--write'], repo, process.env, 600000);
    if (hash.code !== 0) throw new Error('hash ' + id + ': ' + hash.out.trim());
  };

  const cleanEnv = (extra) => {
    const env = { ...process.env, ...extra };
    delete env.TASK_ACCEPT_RUN;
    delete env.TASK_ACCEPT_NONCE;
    delete env.WF_SPAWN_JOURNAL;
    return env;
  };
  const scriptOf = (name) => path.join(repo, 'docs', 'subagent-workflow', 'scripts', name);
  const spawnAs = (id, childId, opts, envExtra) => {
    const args = [scriptOf('task-spawn.mjs'), '--task', 'docs/tasks/' + id, '--child', childId];
    if (opts.node) args.push('--node', opts.node);
    if (opts.journal) args.push('--journal', opts.journal);
    return run(process.execPath, args, repo, cleanEnv(envExtra), 300000);
  };
  const verifyAs = (id, session) => run(process.execPath, [scriptOf('task-verify.mjs'), '--task', 'docs/tasks/' + id, '--allow-missing-red'], repo, cleanEnv({ DSH_SESSION_ID: session, WF_ACTOR_NODE: 'executor' }), 600000);
  const acceptAs = (id, session) => run(process.execPath, [scriptOf('task-accept.mjs'), '--task', 'docs/tasks/' + id, '--acceptor', 'judge', '--key', path.join(keys, 'agent-judge.key.pem'), '--key-id', 'agent-judge', '--allow-missing-red', '--note', 'фикстура: низкий риск'], repo, cleanEnv({ DSH_SESSION_ID: session, WF_ACTOR_NODE: 'executor' }), 600000);
  const acceptRecord = (id) => readJson(path.join(repo, 'docs', 'tasks', id, 'acceptance.json'));
  const spawnFile = (id) => path.join(repo, 'docs', 'tasks', id, 'executor-spawn.json');

  /* c1: запись спавна из ответа хоста + приёмка при fail. */
  addTask('0001');
  const s1 = spawnAs('0001', 'child-1', { node: 'executor', journal });
  if (s1.code !== 0) fail('c1: task-spawn пишет запись', 'exit=' + s1.code + ': ' + s1.out.trim().slice(-400));
  else if (!fs.existsSync(spawnFile('0001'))) fail('c1: task-spawn пишет запись', 'нет executor-spawn.json');
  else {
    const rec = readJson(spawnFile('0001'));
    if (String(rec.childId) !== 'child-1' || String(rec.node) !== 'executor') fail('c1: запись несёт childId и node', JSON.stringify(rec));
    else {
      const v1 = verifyAs('0001', 'session-verify');
      if (v1.code !== 0) fail('c1: verify фикстуры', v1.out.trim().slice(-400));
      else {
        const a1 = acceptAs('0001', 'judge-session');
        if (a1.code !== 0) fail('c1: приёмка с записью спавна при fail', a1.out.trim().slice(-500));
        else {
          const block = acceptRecord('0001').executorSpawn;
          if (!block || String(block.childId) !== 'child-1') fail('c1: acceptance.json несёт executorSpawn', JSON.stringify(block));
          else pass('c1: запись спавна (childId, node) и приёмка при fail');
        }
      }
    }
  }

  /* c2: без записи спавна fail отказывает и называет task-spawn. */
  addTask('0002');
  const v2 = verifyAs('0002', 'session-verify');
  if (v2.code !== 0) fail('c2: verify фикстуры', v2.out.trim().slice(-300));
  else {
    const a2 = acceptAs('0002', 'judge-session');
    if (a2.code === 0) fail('c2: fail без записи спавна', 'exit=0');
    else if (!/task-spawn/u.test(a2.out)) fail('c2: отказ называет task-spawn', a2.out.trim().slice(-500));
    else pass('c2: без записи спавна — отказ с рецептом task-spawn');
  }

  /* c3: childId = сессия verify — это постановщик. */
  addTask('0003');
  const s3 = spawnAs('0003', 'session-verify', { node: 'executor', journal });
  if (s3.code !== 0) fail('c3: task-spawn для 0003', s3.out.trim().slice(-300));
  else {
    const v3 = verifyAs('0003', 'session-verify');
    if (v3.code !== 0) fail('c3: verify фикстуры', v3.out.trim().slice(-300));
    else {
      const a3 = acceptAs('0003', 'judge-session');
      if (a3.code === 0) fail('c3: исполнение постановщиком', 'exit=0');
      else if (!/постановщика/u.test(a3.out)) fail('c3: отказ называет постановщика', a3.out.trim().slice(-500));
      else pass('c3: childId == сессия verify — отказ');
    }
  }

  /* c4: узел не совпадает с объявленным. */
  addTask('0004', 'subagent:executor');
  const s4 = spawnAs('0004', 'child-worker', { node: 'worker', journal });
  if (s4.code !== 0) fail('c4: task-spawn для 0004', s4.out.trim().slice(-300));
  else {
    const v4 = verifyAs('0004', 'session-verify');
    if (v4.code !== 0) fail('c4: verify фикстуры', v4.out.trim().slice(-300));
    else {
      const a4 = acceptAs('0004', 'judge-session');
      if (a4.code === 0) fail('c4: расхождение узла', 'exit=0');
      else if (!/не совпадает с объявленным/u.test(a4.out)) fail('c4: отказ называет расхождение узла', a4.out.trim().slice(-500));
      else pass('c4: узел не совпадает с объявленным — отказ');
    }
  }

  /* c5: журнал — известный childId, неизвестный, отсутствующий журнал. */
  const known = spawnAs('0001', 'child-1', { node: 'executor', journal });
  if (known.code !== 0) fail('c5: известный childId в журнале', known.out.trim().slice(-300));
  const unknown = spawnAs('0001', 'child-unknown', { node: 'executor', journal });
  if (unknown.code === 0) fail('c5: неизвестный childId в журнале', 'exit=0');
  else if (!/журнал|childId/u.test(unknown.out)) fail('c5: отказ называет журнал', unknown.out.trim().slice(-400));
  const noJournal = spawnAs('0001', 'child-1', { node: 'executor', journal: path.join(repo, 'нет-такого.json') });
  if (noJournal.code !== 0) fail('c5: нет журнала — note, а не отказ', noJournal.out.trim().slice(-300));
  else if (!/журнал/iu.test(noJournal.out)) fail('c5: отсутствие журнала названо', noJournal.out.trim().slice(-300));
  if (failed === 0) pass('c5: журнал — подтверждение, неизвестный childId, отсутствие журнала');

  /* c6: warn без записи спавна — приёмка проходит с предупреждением. */
  setPolicy('warn');
  addTask('0005');
  const v5 = verifyAs('0005', 'session-verify');
  const a5 = v5.code === 0 ? acceptAs('0005', 'judge-session') : v5;
  if (v5.code !== 0) fail('c6: verify фикстуры', v5.out.trim().slice(-300));
  else if (a5.code !== 0) fail('c6: warn без записи спавна проходит', a5.out.trim().slice(-500));
  else if (!/WARN/u.test(a5.out)) fail('c6: warn печатает предупреждение', a5.out.trim().slice(-400));
  else pass('c6: warn без записи спавна — приёмка с предупреждением');
} catch (error) {
  fail('фикстура', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(keys, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(journal, { force: true }); } catch { /* ignore */ }
}

if (failed > 0) { console.log(''); console.log('EXECUTOR-SPAWN FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('EXECUTOR-SPAWN OK');
