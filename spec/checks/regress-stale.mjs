#!/usr/bin/env node
/*
 * 0225: долг в allowlist регресса должен быть живым.
 *
 * Дефект (structure--24, п.3): запись allowlist, чей критерий давно починен,
 * продолжает «разрешать» провал — список долга превращается в свалку, и fail
 * по регрессу не включить. Здесь проверяется:
 *   c1 — запись, подавившая реальный провал, считается использованной (used);
 *   c2 — запись, чей критерий прошёл (долг закрыт), попадает в stale и названа;
 *   c3 — запись задания вне отбора — не мёртвая, а непроверенная (unexercised);
 *   c4 — reviewBy в пределах 7 дней попадает в expiring, просроченный — в провал;
 *   c5 — сводка приёмки несёт stale/expiring (summarizeRegressReport).
 *
 * Фикстура: init, два принятых задания (0001 — ломается позже, 0002 — вне отбора),
 * allowlist из трёх записей. Тяжёлые вызовы — через deployed scripts фикстуры.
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

function run(cmd, args, cwd, env, timeout = 900000) {
  const result = spawnSyncPipeFree(cmd, args, { cwd, encoding: 'utf8', env: env || process.env, timeout });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}
function git(repo, args) { return run('git', ['-C', repo, ...args], repo); }
function nodeAt(repo, rel, args, env) {
  return run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', rel), ...args], repo, { ...process.env, DSH_SESSION_ID: 'regress-stale-fixture', ...(env || {}) });
}
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function commit(repo, message) {
  git(repo, ['add', '-A']);
  const c = git(repo, ['commit', '-q', '-m', message + ' [workflow-bypass: фикстура проверки]']);
  if (c.code !== 0) throw new Error('commit "' + message + '": ' + c.out.trim());
}

function addTask(repo, id, { covers, command, extra = [] }) {
  const dir = path.join(repo, 'docs', 'tasks', id);
  const meta = {
    id, version: 1, title: 'фикстура ' + id, risk: 'low', created: '2026-11-30',
    owner: 'fixture', executor: 'subagent:executor', acceptor: 'subagent:judge',
    issuedBy: { kind: 'agent', session: 'issuer-session', model: 'model-x' },
    base: 'HEAD', criteria: 'criteria.json',
    allowedPaths: ['src/**', 'other/**', 'docs/tasks/' + id + '/**'],
    protectedPaths: ['docs/tasks/' + id + '/task.md', 'docs/tasks/' + id + '/criteria.json'],
    redAllowDirty: ['docs/tasks/' + id + '/**'], hashExclude: [], decisions: [],
  };
  const criteria = { task: id, criteria: [
    { id: 'C1', title: 'поведение', command, covers, timeoutMs: 300000, expect: { exitCode: 0 }, tags: ['fast'] },
    ...extra,
  ] };
  write(path.join(dir, 'task.md'), ['# Задание ' + id, '', '<!-- TASK-META', JSON.stringify(meta, null, 2), '-->', '', '## Цель', '', 'Фикстура.', '', '<!-- CRITERIA:BEGIN -->', '## Критерии приёмки', '', '| ID | Проверка | Ожидание |', '| --- | --- | --- |', '| C1 | ok | exit 0 |', '<!-- CRITERIA:END -->', ''].join('\n'));
  write(path.join(dir, 'criteria.json'), JSON.stringify(criteria, null, 2) + '\n');
}

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-regress-stale-'));
const keys = repo + '-keys';
try {
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'stale@local']);
  git(repo, ['config', 'user.name', 'stale']);
  const init = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'init.mjs'), '--repo', repo, '--force', '--key-out', keys], PKG);
  if (init.code !== 0) throw new Error('init: ' + init.out.trim());
  write(path.join(repo, 'src', 'value.txt'), 'ok\n');
  write(path.join(repo, 'other', 'value.txt'), 'ok\n');
  commit(repo, 'base');

  const acceptTask = (id) => {
    commit(repo, 'task ' + id + ': контракт');
    const hash = nodeAt(repo, 'task-hash.mjs', ['--task', 'docs/tasks/' + id, '--write']);
    if (hash.code !== 0) throw new Error('hash ' + id + ': ' + hash.out.trim());
    const verify = nodeAt(repo, 'task-verify.mjs', ['--task', 'docs/tasks/' + id, '--allow-missing-red']);
    if (verify.code !== 0) throw new Error('verify ' + id + ': ' + verify.out.trim());
    const accept = nodeAt(repo, 'task-accept.mjs', ['--task', 'docs/tasks/' + id, '--acceptor', 'judge', '--key', path.join(keys, 'agent-judge.key.pem'), '--key-id', 'agent-judge', '--allow-missing-red', '--note', 'фикстура']);
    if (accept.code !== 0) throw new Error('accept ' + id + ': ' + accept.out.trim());
    commit(repo, 'task ' + id + ': приёмка (metadata)');
  };

  /* 0001: C1 читает src (позже сломаем), C2 всегда зелёный — его долг закроется. */
  addTask(repo, '0001', {
    covers: ['src/**'],
    command: "node -e \"const fs=require('fs');process.exit(fs.readFileSync('src/value.txt','utf8').trim()==='ok'?0:1)\"",
    extra: [{ id: 'C2', title: 'зелёный', command: 'node -e "process.exit(0)"', covers: ['src/**'], timeoutMs: 60000, expect: { exitCode: 0 }, tags: ['fast'] }],
  });
  acceptTask('0001');
  /* 0002: вне отбора по changed — его запись не мёртвая, а непроверенная. */
  addTask(repo, '0002', { covers: ['other/**'], command: 'node -e "process.exit(0)"' });
  acceptTask('0002');

  const soon = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  write(path.join(repo, 'docs', 'subagent-workflow', 'regress.allowlist.json'), JSON.stringify({
    entries: [
      { task: '0001', criteria: ['C1'], reason: 'предсуществующий провал', owner: 'fixture', reviewBy: '2999-01-01' },
      { task: '0001', criteria: ['C2'], reason: 'долг, который уже закрыт', owner: 'fixture', reviewBy: '2999-01-01' },
      { task: '0002', criteria: ['C1'], reason: 'вне отбора', owner: 'fixture', reviewBy: soon },
    ],
  }, null, 2) + '\n');
  write(path.join(repo, 'src', 'value.txt'), 'bad\n');

  const regress = nodeAt(repo, 'task-regress.mjs', ['--repo', repo, '--changed', 'src/value.txt', '--out', 'regress.json']);
  if (regress.code !== 0) {
    fail('c1: прогон регресса', 'exit=' + regress.code + ': ' + regress.out.trim().slice(-400));
  } else {
    const report = readJson(path.join(repo, 'regress.json'));
    const detail = report.allowlist && report.allowlist.entriesDetail;
    if (!detail) fail('c1: отчёт несёт разбор allowlist', JSON.stringify(report.allowlist));
    else {
      if (detail.used !== 1) fail('c1: использованная запись', 'used=' + detail.used);
      else pass('c1: запись, подавившая провал, считается использованной');
      const staleNames = (detail.staleEntries || []).map((entry) => entry.task + '/' + entry.criteria.join(','));
      if (detail.stale !== 1 || !staleNames.includes('0001/C2')) fail('c2: мёртвая запись названа', JSON.stringify({ stale: detail.stale, staleNames }));
      else pass('c2: запись с закрытым долгом — stale и названа');
      if (detail.unexercised !== 1 || !(detail.unexercisedEntries || []).some((entry) => entry.task === '0002')) fail('c3: непроверенная запись', JSON.stringify({ unexercised: detail.unexercised }));
      else pass('c3: запись вне отбора — непроверенная, а не мёртвая');
      if (detail.expiring !== 1) fail('c4: близкий reviewBy', 'expiring=' + detail.expiring);
      else pass('c4: reviewBy в пределах 7 дней — expiring');
      /* c5: сводка приёмки несёт те же числа. */
      const mod = await import(pathToFileURL(path.join(PKG, 'spec', 'scripts', 'lib', 'accept', 'regress.mjs')).href);
      const summary = mod.summarizeRegressReport(report, { policy: 'fail', changed: ['src/value.txt'], budgetMs: 600000 }).summary;
      if (summary.stale !== 1 || summary.expiring !== 1) fail('c5: сводка приёмки', JSON.stringify(summary));
      else pass('c5: сводка приёмки несёт stale/expiring');
    }
  }
  /* Просроченная запись не подавляет провал — как и прежде. */
  write(path.join(repo, 'docs', 'subagent-workflow', 'regress.allowlist.json'), JSON.stringify({
    entries: [{ task: '0001', criteria: ['C1'], reason: 'просрочено', owner: 'fixture', reviewBy: '2020-01-01' }],
  }, null, 2) + '\n');
  /* Просрочка не подавляет только при --strict (0198): без strict запись подавляет и помечается. */
  const expired = nodeAt(repo, 'task-regress.mjs', ['--repo', repo, '--changed', 'src/value.txt', '--strict', '--out', 'regress2.json']);
  if (expired.code === 0) fail('c4: просроченная запись не подавляет', 'exit=0');
  else pass('c4: просроченная запись провал не подавляет');
} catch (error) {
  fail('фикстура', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(keys, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed > 0) { console.log(''); console.log('REGRESS-STALE FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('REGRESS-STALE OK');
