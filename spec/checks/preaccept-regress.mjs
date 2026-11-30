#!/usr/bin/env node
/*
 * 0199 (T1): пред-приёмочный регресс.
 *
 * После verify и до accepted приёмка перезапускает критерии уже принятых заданий,
 * чьи covers пересекают пути кандидата. Политика проекта:
 *   workflow.config.json -> regress.preAccept: off | warn | fail
 *   regress.preAcceptBudgetMs (по умолчанию 600000)
 *
 * Базовая фикстура (init, принятая задача 0001) готовится один раз и клонируется
 * на сценарий: иначе каждый сценарий тратит десятки секунд и под параллельной
 * нагрузкой judge не укладывается в таймаут критерия.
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

const caseId = process.argv[2] || 'all';
let failed = 0;
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => { failed += 1; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); };

const T0 = Date.now();
const mark = (name) => { if (process.env.WF_PREACCEPT_TIME === '1') console.error('[time] ' + name + ' ' + (Date.now() - T0) + 'ms'); };
function run(cmd, args, cwd, env, timeout = 900000) {
  const result = spawnSyncPipeFree(cmd, args, { cwd, encoding: 'utf8', env: env || process.env, timeout });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}
function git(repo, args) { return run('git', ['-C', repo, ...args], repo); }
function nodeAt(repo, rel, args, env) {
  return run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', rel), ...args], repo, { ...process.env, DSH_SESSION_ID: 'preaccept-fixture', ...(env || {}) });
}
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
function commit(repo, message) {
  git(repo, ['add', '-A']);
  /* Фикстура живёт вне задания: guard пропускаем меткой обхода, след остаётся в аудите. */
  const c = git(repo, ['commit', '-q', '-m', message + ' [workflow-bypass: фикстура проверки]']);
  if (c.code !== 0) throw new Error('commit "' + message + '": ' + c.out.trim());
}

function taskBody(id, meta, criteriaRows) {
  return ['# Задание ' + id, '', '<!-- TASK-META', JSON.stringify(meta, null, 2), '-->', '', '## Цель', '', 'Фикстура.', '', '<!-- CRITERIA:BEGIN -->', '## Критерии приёмки', '', '| ID | Проверка | Ожидание |', '| --- | --- | --- |', ...criteriaRows, '<!-- CRITERIA:END -->', ''].join('\n');
}
function criteriaRowsFor(criteria) {
  return criteria.criteria.map((item) => '| ' + item.id + ' | ' + item.command.replace(/\|/gu, '\\|') + ' | exit 0 |');
}
function addTask(repo, id, { allowedPaths, covers, command, extraCriteria = [] }) {
  const dir = path.join(repo, 'docs', 'tasks', id);
  const meta = {
    id, version: 1, title: 'фикстура ' + id, risk: 'low', created: '2026-11-29',
    owner: 'fixture', executor: 'subagent:executor', acceptor: 'subagent:judge',
    issuedBy: { kind: 'agent', session: 'issuer-session', model: 'model-x' },
    base: 'HEAD', criteria: 'criteria.json',
    allowedPaths, protectedPaths: ['docs/tasks/' + id + '/task.md', 'docs/tasks/' + id + '/criteria.json'],
    redAllowDirty: ['docs/tasks/' + id + '/**'], hashExclude: [], decisions: [],
  };
  const criteria = {
    task: id,
    criteria: [
      { id: 'C1', title: 'поведение', command, covers, timeoutMs: 300000, expect: { exitCode: 0 }, tags: ['fast'] },
      ...extraCriteria,
    ],
  };
  write(path.join(dir, 'task.md'), taskBody(id, meta, criteriaRowsFor(criteria)));
  write(path.join(dir, 'criteria.json'), JSON.stringify(criteria, null, 2) + '\n');
}

function acceptTask(repo, keys, id) {
  const args = ['--task', 'docs/tasks/' + id, '--acceptor', 'judge', '--key', path.join(keys, 'agent-judge.key.pem'), '--key-id', 'agent-judge', '--allow-missing-red', '--note', 'фикстура: низкий риск'];
  return nodeAt(repo, 'task-accept.mjs', args);
}

function makeRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-preaccept-template-'));
  const keys = repo + '-keys';
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'preaccept@local']);
  git(repo, ['config', 'user.name', 'preaccept']);
  mark('repo-start');
  const init = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'init.mjs'), '--repo', repo, '--force', '--key-out', keys], PKG);
  mark('init-done');
  if (init.code !== 0) throw new Error('init: ' + init.out.trim());
  write(path.join(repo, 'src', 'value.txt'), 'ok\n');
  commit(repo, 'base src');
  return { repo, keys };
}

function prepareAcceptedTask(repo, keys) {
  addTask(repo, '0001', {
    allowedPaths: ['src/**', 'docs/tasks/0001/**'],
    covers: ['src/**'],
    command: "node -e \"const fs=require('fs');process.exit(fs.readFileSync('src/value.txt','utf8').trim()==='ok'?0:1)\"",
  });
  commit(repo, 'task 0001: контракт');
  const hash = nodeAt(repo, 'task-hash.mjs', ['--task', 'docs/tasks/0001', '--write']);
  if (hash.code !== 0) throw new Error('hash 0001: ' + hash.out.trim());
  const verify = nodeAt(repo, 'task-verify.mjs', ['--task', 'docs/tasks/0001', '--allow-missing-red']);
  if (verify.code !== 0) throw new Error('verify 0001: ' + verify.out.trim());
  mark('verify-0001-done');
  const accept = acceptTask(repo, keys, '0001');
  mark('accept-0001-done');
  if (accept.code !== 0) throw new Error('accept 0001: ' + accept.out.trim());
  commit(repo, 'task 0001: приёмка (metadata)');
}

/*
 * Критерии verify идут параллельно, и каждая проверка — тяжёлая фикстура.
 * Под нагрузкой вложенные accept/verify упираются в собственные таймауты,
 * поэтому проверки сериализуются файловым замком: медленнее, но честно.
 */
const LOCK = path.join(os.tmpdir(), 'wf-preaccept-regress.lock');
function acquireLock() {
  const started = Date.now();
  for (;;) {
    try {
      const fd = fs.openSync(LOCK, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const owner = Number(fs.readFileSync(LOCK, 'utf8'));
        let alive = false;
        try { process.kill(owner, 0); alive = true; } catch (probe) { alive = probe && probe.code === 'EPERM'; }
        if (!Number.isFinite(owner) || owner <= 0 || !alive) fs.rmSync(LOCK, { force: true });
        else if (Date.now() - fs.statSync(LOCK).mtimeMs > 20 * 60000) fs.rmSync(LOCK, { force: true });
      } catch { /* замок исчез — повторим */ }
      if (Date.now() - started > 20 * 60000) throw new Error('замок проверки не освободился за 20 минут');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}
function releaseLock() { try { fs.rmSync(LOCK, { force: true }); } catch { /* ignore */ } }

let template = null;
function templateRepo() {
  if (!template) {
    const { repo, keys } = makeRepo();
    prepareAcceptedTask(repo, keys);
    template = { repo, keys };
  }
  return template;
}
function withRepo(body) {
  const base = templateRepo();
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-preaccept-case-'));
  fs.cpSync(base.repo, repo, { recursive: true });
  try { body(repo, base.keys); } catch (error) { fail('фикстура: ' + caseId, error && error.message ? error.message : String(error)); } finally { cleanup(repo); }
}
function cleanupTemplate() { if (template) { cleanup(template.repo); cleanup(template.keys); template = null; } }

function setPolicy(repo, policy, budgetMs, allowlist) {
  const file = path.join(repo, 'docs', 'subagent-workflow', 'workflow.config.json');
  const config = readJson(file);
  if (policy === null) delete config.regress;
  else {
    config.regress = { preAccept: policy };
    if (budgetMs !== undefined) config.regress.preAcceptBudgetMs = budgetMs;
  }
  write(file, JSON.stringify(config, null, 2) + '\n');
  if (allowlist) write(path.join(repo, 'docs', 'subagent-workflow', 'regress.allowlist.json'), JSON.stringify({ version: 1, entries: allowlist }, null, 2) + '\n');
  if (git(repo, ['status', '--porcelain']).out.trim() !== '') commit(repo, 'config: regress preAccept=' + String(policy));
}

function prepareCandidate(repo, id, { change = { file: 'src/value.txt', text: 'broken\n' }, allowedPaths, covers }) {
  addTask(repo, id, {
    allowedPaths: allowedPaths || ['src/**', 'docs/tasks/' + id + '/**'],
    covers: covers || ['src/**'],
    command: 'node -e "process.exit(0)"',
  });
  commit(repo, 'task ' + id + ': контракт');
  write(path.join(repo, change.file), change.text);
  const hash = nodeAt(repo, 'task-hash.mjs', ['--task', 'docs/tasks/' + id, '--write']);
  if (hash.code !== 0) throw new Error('hash ' + id + ': ' + hash.out.trim());
  const verify = nodeAt(repo, 'task-verify.mjs', ['--task', 'docs/tasks/' + id, '--allow-missing-red']);
  mark('verify-' + id + '-done');
  if (verify.code !== 0) throw new Error('verify ' + id + ': ' + verify.out.trim());
}
function acceptCandidate(repo, keys, extra = []) {
  const args = ['--task', 'docs/tasks/0002', '--acceptor', 'judge', '--key', path.join(keys, 'agent-judge.key.pem'), '--key-id', 'agent-judge', '--allow-missing-red', '--note', 'фикстура: низкий риск', ...extra];
  return nodeAt(repo, 'task-accept.mjs', args);
}
function recordOf(repo) {
  const file = path.join(repo, 'docs', 'tasks', '0002', 'acceptance.json');
  return fs.existsSync(file) ? readJson(file) : null;
}
function gateRows(repo) {
  const file = path.join(repo, 'docs', 'tasks', '0002', 'gates.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line));
}

function c1() { withRepo((repo, keys) => {
  setPolicy(repo, 'fail');
  mark('policy-done');
  prepareCandidate(repo, '0002', {});
  mark('candidate-ready');
  const accept = acceptCandidate(repo, keys);
  mark('accept-done');
  if (accept.code === 0) return fail('c1: fail останавливает приёмку', 'exit=0');
  if (!/регресс|regress/u.test(accept.out)) return fail('c1: fail останавливает приёмку', 'в отказе нет слова регресс: ' + accept.out.trim().slice(0, 300));
  if (!/0001/u.test(accept.out) || !/C1/u.test(accept.out)) return fail('c1: отказ называет задачу и критерий', accept.out.trim().slice(0, 300));
  /* 0209: перечень провалов не должен читаться как весь отбор — названо, сколько отобрано и сколько провалилось. */
  if (!/отобрано заданий: \d+, провалились: \d+/u.test(accept.out)) return fail('c1: отказ называет размер отбора и число провалов', accept.out.trim().slice(0, 400));
  if (recordOf(repo)) return fail('c1: запись приёмки не пишется', 'acceptance.json появился');
  if (gateRows(repo).some((row) => row.kind === 'accept')) return fail('c1: строки accept нет', 'gates.jsonl содержит accept');
  pass('c1: fail останавливает приёмку до записи и называет задачу с критерием');
}); }

function c2() { withRepo((repo, keys) => {
  setPolicy(repo, 'warn');
  prepareCandidate(repo, '0002', {});
  const accept = acceptCandidate(repo, keys);
  if (accept.code !== 0) return fail('c2: warn пропускает приёмку', accept.out.trim().slice(0, 300));
  const record = recordOf(repo);
  if (!record) return fail('c2: warn пропускает приёмку', 'нет записи');
  if (!record.regress || record.regress.policy !== 'warn' || record.regress.warned !== true) {
    return fail('c2: запись несёт предупреждение', JSON.stringify(record.regress));
  }
  if (!gateRows(repo).some((row) => JSON.stringify(row).includes('regress'))) return fail('c2: строка в gates.jsonl', 'нет упоминания regress');
  pass('c2: warn пропускает и оставляет предупреждение в записи и журнале');
}); }

function c3() { withRepo((repo, keys) => {
  setPolicy(repo, null);
  prepareCandidate(repo, '0002', {});
  const accept = acceptCandidate(repo, keys);
  if (accept.code !== 0) return fail('c3: off по умолчанию не меняет приёмку', accept.out.trim().slice(0, 300));
  const record = recordOf(repo);
  if (!record) return fail('c3: запись есть', 'нет записи');
  if ('regress' in record) return fail('c3: off не пишет regress', JSON.stringify(record.regress));
  pass('c3: off по умолчанию не запускает регресс');
}); }

function c4() { withRepo((repo, keys) => {
  setPolicy(repo, 'fail');
  prepareCandidate(repo, '0002', { change: { file: 'notes/ok.txt', text: 'ok\n' }, allowedPaths: ['notes/**', 'docs/tasks/0002/**'], covers: ['notes/**'] });
  const accept = acceptCandidate(repo, keys);
  if (accept.code !== 0) return fail('c4: нет пересечения covers — нет ложного отказа', accept.out.trim().slice(0, 400));
  pass('c4: кандидат вне covers принимается при fail');
}); }

function acceptFixtureTask(repo, keys, id, command, extraCriteria = []) {
  addTask(repo, id, { allowedPaths: ['src/**', 'docs/tasks/' + id + '/**'], covers: ['src/**'], command, extraCriteria });
  commit(repo, 'task ' + id + ': контракт');
  const hash = nodeAt(repo, 'task-hash.mjs', ['--task', 'docs/tasks/' + id, '--write']);
  if (hash.code !== 0) throw new Error('hash ' + id + ': ' + hash.out.trim());
  const verify = nodeAt(repo, 'task-verify.mjs', ['--task', 'docs/tasks/' + id, '--allow-missing-red']);
  if (verify.code !== 0) throw new Error('verify ' + id + ': ' + verify.out.trim());
  const accept = acceptTask(repo, keys, id);
  if (accept.code !== 0) throw new Error('accept ' + id + ': ' + accept.out.trim());
  commit(repo, 'task ' + id + ': приёмка (metadata)');
}

function c5() { withRepo((repo, keys) => {
  acceptFixtureTask(repo, keys, '0003', 'node -e "setTimeout(()=>process.exit(0),300)"');
  setPolicy(repo, 'fail', 1);
  prepareCandidate(repo, '0002', {});
  const accept = acceptCandidate(repo, keys);
  if (accept.code === 0) return fail('c5: исчерпание бюджета останавливает приёмку', 'exit=0');
  if (!/не прогнан|бюджет|budget/u.test(accept.out)) return fail('c5: отказ называет бюджет', accept.out.trim().slice(0, 400));
  if (recordOf(repo)) return fail('c5: запись не пишется', 'acceptance.json появился');
  pass('c5: бюджет без «не успели — значит зелено»');
}); }

function allowlistScenario(expired, expectAccept) { withRepo((repo, keys) => {
  const reviewBy = expired ? '2020-01-01' : '2099-01-01';
  setPolicy(repo, 'fail', undefined, [{ task: '0001', criteria: ['C1'], reason: 'известный долг', reviewBy }]);
  prepareCandidate(repo, '0002', {});
  const accept = acceptCandidate(repo, keys);
  if (expectAccept) {
    if (accept.code !== 0) return fail('c6: allowlist снимает известный долг', accept.out.trim().slice(0, 300));
    const record = recordOf(repo);
    if (!record || !record.regress || Number(record.regress.allowed || 0) < 1) return fail('c6: allowlist виден в записи', JSON.stringify(record && record.regress));
    pass('c6: allowlist снимает известный долг и остаётся видимым');
  } else {
    if (accept.code === 0) return fail('c6b: просроченный reviewBy не подавляет', 'exit=0');
    pass('c6b: просроченный reviewBy не подавляет провал');
  }
}); }

function c7() { withRepo((repo, keys) => {
  acceptFixtureTask(repo, keys, '0004', 'node -e "process.exit(0)"', [
    { id: 'C2', title: 'границы', command: "node -e \"const fs=require('fs');const f='src/other.txt';process.exit(fs.existsSync(f) && fs.readFileSync(f,'utf8').trim()!=='ok'?1:0)\"", covers: ['src/**'], timeoutMs: 300000, expect: { exitCode: 0 }, tags: ['scope'] },
  ]);
  setPolicy(repo, 'fail');
  prepareCandidate(repo, '0002', { change: { file: 'src/other.txt', text: 'changed\n' } });
  const accept = acceptCandidate(repo, keys);
  if (accept.code !== 0) return fail('c7: scope-критерий старой задачи не даёт ложного отказа', accept.out.trim().slice(0, 400));
  pass('c7: scope-критерий старой задачи пропущен в режиме changed');
}); }

function c8() { withRepo((repo, keys) => {
  setPolicy(repo, 'fail');
  prepareCandidate(repo, '0002', {});
  const accept = acceptCandidate(repo, keys, ['--dry-run']);
  if (accept.code !== 0) return fail('c8: dry-run регресс не гоняет', accept.out.trim().slice(0, 400));
  if (/\bregress\b|регресс/iu.test(accept.out)) return fail('c8: dry-run не запускает регресс', accept.out.trim().slice(0, 400));
  pass('c8: dry-run регресс не гоняет');
}); }

const cases = { c1, c2, c3, c4, c5, c6: () => allowlistScenario(false, true), c6b: () => allowlistScenario(true, false), c7, c8 };
try {
  acquireLock();
  if (caseId === 'all') for (const fn of Object.values(cases)) fn();
  else if (caseId === 'rest') { c3(); c4(); c7(); c8(); }
  else if (cases[caseId]) cases[caseId]();
  else { console.log('FAIL неизвестный сценарий: ' + caseId); failed += 1; }
} finally {
  cleanupTemplate();
  releaseLock();
}
if (failed > 0) {
  console.log('');
  console.log('PREACCEPT FAIL: ' + failed);
  process.exit(1);
}
console.log('');
console.log('PREACCEPT OK' + (caseId === 'all' ? '' : ' ' + caseId));
