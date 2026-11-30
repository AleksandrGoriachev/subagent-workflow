#!/usr/bin/env node
/*
 * 0202: повторная приёмка на HEAD=собственный кандидат (письмо structure--14, п.2).
 *
 * structure: task-accept создал кандидата и подписал запись, HEAD остался на контракте;
 * второй прогон отказал «коммиты после контракта задели пути задания», и единственным
 * путём был ручной reset, который уничтожил незакоммиченную запись. Здесь проверяется:
 *
 *   c2 — HEAD на собственном кандидате: отказ называет «задание уже принято», а не
 *        дрейф HEAD; запись не портится и reset не требуется;
 *   c1 — запись потеряна (сбой финализации): повторная приёмка на том же кандидате
 *        проходит, запись пишется заново, строка accept в журнале вторая;
 *   c3 — чужой коммит после контракта, задевший каталог задания, по-прежнему отказ.
 *
 * Фикстура — одноразовый git-репозиторий с init пакета; проверка сериализуется
 * файловым замком, чтобы параллельный прогон критериев не пересекался по каталогу.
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
  return run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', rel), ...args], repo, { ...process.env, DSH_SESSION_ID: 'reaccept-fixture' });
}
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function commit(repo, message) {
  git(repo, ['add', '-A']);
  /* Фикстура живёт вне задания: guard пропускаем меткой обхода, след остаётся в аудите. */
  const c = git(repo, ['commit', '-q', '-m', message + ' [workflow-bypass: фикстура проверки]']);
  if (c.code !== 0) throw new Error('commit "' + message + '": ' + c.out.trim());
}

const LOCK = path.join(os.tmpdir(), 'wf-accept-reaccept.lock');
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

function taskBody(id, meta, criteriaRows) {
  return ['# Задание ' + id, '', '<!-- TASK-META', JSON.stringify(meta, null, 2), '-->', '', '## Цель', '', 'Фикстура.', '', '<!-- CRITERIA:BEGIN -->', '## Критерии приёмки', '', '| ID | Проверка | Ожидание |', '| --- | --- | --- |', ...criteriaRows, '<!-- CRITERIA:END -->', ''].join('\n');
}

function addTask(repo, id) {
  const dir = path.join(repo, 'docs', 'tasks', id);
  const meta = {
    id, version: 1, title: 'фикстура ' + id, risk: 'low', created: '2026-11-30',
    owner: 'fixture', executor: 'subagent:executor', acceptor: 'subagent:judge',
    issuedBy: { kind: 'agent', session: 'issuer-session', model: 'model-x' },
    base: 'HEAD', criteria: 'criteria.json',
    allowedPaths: ['src/**', 'docs/tasks/' + id + '/**'],
    protectedPaths: ['docs/tasks/' + id + '/task.md', 'docs/tasks/' + id + '/criteria.json'],
    redAllowDirty: ['docs/tasks/' + id + '/**'], hashExclude: [], decisions: [],
  };
  const criteria = {
    task: id,
    criteria: [{ id: 'C1', title: 'поведение', command: 'node -e "process.exit(0)"', covers: ['src/**'], timeoutMs: 300000, expect: { exitCode: 0 }, tags: ['fast'] }],
  };
  write(path.join(dir, 'task.md'), taskBody(id, meta, criteria.criteria.map((item) => '| ' + item.id + ' | ' + item.command.replace(/\|/gu, '\\|') + ' | exit 0 |')));
  write(path.join(dir, 'criteria.json'), JSON.stringify(criteria, null, 2) + '\n');
}

function makeRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-reaccept-'));
  const keys = repo + '-keys';
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'reaccept@local']);
  git(repo, ['config', 'user.name', 'reaccept']);
  const init = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'init.mjs'), '--repo', repo, '--force', '--key-out', keys], PKG);
  if (init.code !== 0) throw new Error('init: ' + init.out.trim());
  write(path.join(repo, 'src', 'value.txt'), 'ok\n');
  commit(repo, 'base src');
  return { repo, keys };
}

function accept(repo, keys, taskId = '0001') {
  return nodeAt(repo, 'task-accept.mjs', ['--task', 'docs/tasks/' + taskId, '--acceptor', 'judge', '--key', path.join(keys, 'agent-judge.key.pem'), '--key-id', 'agent-judge', '--allow-missing-red', '--note', 'фикстура: низкий риск']);
}

const taskDir = (repo) => path.join(repo, 'docs', 'tasks', '0001');
const acceptancePath = (repo) => path.join(taskDir(repo), 'acceptance.json');
function recordOf(repo) { return fs.existsSync(acceptancePath(repo)) ? readJson(acceptancePath(repo)) : null; }
function gateRows(repo) {
  const file = path.join(taskDir(repo), 'gates.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/u).filter(Boolean).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
}

const f = makeRepo();
try {
  addTask(f.repo, '0001');
  commit(f.repo, 'task 0001: контракт');
  const hash = nodeAt(f.repo, 'task-hash.mjs', ['--task', 'docs/tasks/0001', '--write']);
  if (hash.code !== 0) throw new Error('hash: ' + hash.out.trim());
  /*
   * 0204: verify ДО приёмки — как в рабочем цикле. Без него журнал ворот и его tip
   * не попадают в кандидата, и дефект «tip не считается артефактом» не проявляется:
   * именно этот порядок был в пробах structure (0431) и в развёрнутой копии.
   */
  const preVerify = nodeAt(f.repo, 'task-verify.mjs', ['--task', 'docs/tasks/0001', '--allow-missing-red']);
  if (preVerify.code !== 0) throw new Error('verify перед приёмкой: ' + preVerify.out.trim().slice(-400));
  const first = accept(f.repo, f.keys);
  if (first.code !== 0) throw new Error('первая приёмка: ' + first.out.trim().slice(-600));
  const firstRecord = recordOf(f.repo);
  const candidate = String(firstRecord && firstRecord.candidateCommit || '');
  if (candidate === '') throw new Error('первая приёмка не назвала кандидата: ' + first.out.trim().slice(-600));
  const reset = git(f.repo, ['reset', '--hard', candidate]);
  if (reset.code !== 0) throw new Error('reset --hard ' + candidate + ': ' + reset.out.trim());

  /* c2: запись на месте, HEAD — свой кандидат. */
  const second = accept(f.repo, f.keys);
  if (second.code === 0) fail('c2: повторная приёмка при готовой записи', 'exit=0 — должна назвать состояние');
  else {
    if (/ожидалось/u.test(second.out)) fail('c2: отказ не должен ссылаться на дрейф HEAD', second.out.trim().slice(-400));
    if (!/уже принято/u.test(second.out)) fail('c2: отказ называет состояние «уже принято»', second.out.trim().slice(-400));
  }
  const kept = recordOf(f.repo);
  if (!kept || kept.status !== 'accepted' || String(kept.candidateCommit || '') !== candidate) fail('c2: запись не испорчена', JSON.stringify(kept && { status: kept.status, candidate: kept.candidateCommit }));
  pass('c2: HEAD на своём кандидате — состояние названо, reset не нужен');

  /* c1: сбой финализации — запись потеряна. */
  git(f.repo, ['add', 'docs/tasks/0001/acceptance.json']);
  const reset2 = git(f.repo, ['reset', '--hard', candidate]);
  if (reset2.code !== 0) throw new Error('reset --hard (потеря записи): ' + reset2.out.trim());
  if (fs.existsSync(acceptancePath(f.repo))) fs.rmSync(acceptancePath(f.repo), { force: true });
  const third = accept(f.repo, f.keys);
  if (third.code !== 0) fail('c1: повторная приёмка на своём кандидате', third.out.trim().slice(-600));
  else {
    const restored = recordOf(f.repo);
    if (!restored) fail('c1: запись восстановлена', 'acceptance.json нет');
    else {
      if (restored.status !== 'accepted') fail('c1: запись принята', 'status=' + String(restored.status));
      if (String(restored.candidateCommit || '') === '') fail('c1: запись называет кандидата', JSON.stringify(restored.candidateCommit));
    }
    const rows = gateRows(f.repo).filter((row) => row.kind === 'accept' && String(row.verdict) !== 'void');
    if (rows.length < 2) fail('c1: строка accept в журнале', 'строк accept: ' + rows.length);
    pass('c1: повторная приёмка после потери записи проходит без ручного reset');
  }

  /*
   * 0214: штатная финализация — metadata-коммит с ПРОИЗВОЛЬНОЙ темой (не «task 0001:»).
   * Гейт 2.8.1 узнавал свой коммит по теме; письмо structure--18 показало, что тема
   * бывает другой, и повтор упирался в дрейф. Теперь послабление — по валидной записи.
   */
  git(f.repo, ['add', 'docs/tasks/0001']);
  const metaCommit = git(f.repo, ['commit', '-q', '-m', 'фиксация приёмки 0001 (metadata) [workflow-bypass: фикстура проверки]']);
  if (metaCommit.code !== 0) throw new Error('metadata-коммит: ' + metaCommit.out.trim());

  /* c2b: запись на месте, HEAD — metadata-коммит с чужой темой. */
  const afterMeta = accept(f.repo, f.keys);
  if (afterMeta.code === 0) fail('c2b: повтор после metadata-коммита', 'exit=0 — должна назвать состояние');
  else {
    if (/задели пути задания/u.test(afterMeta.out)) fail('c2b: повтор после metadata-коммита не должен быть дрейфом', afterMeta.out.trim().slice(-500));
    else if (!/уже принято/u.test(afterMeta.out)) fail('c2b: отказ называет состояние «уже принято»', afterMeta.out.trim().slice(-400));
    else pass('c2b: metadata-коммит с произвольной темой — повтор говорит «уже принято»');
  }

  /* c1b: запись потеряна уже после metadata-коммита — восстановление без reset. */
  if (fs.existsSync(acceptancePath(f.repo))) fs.rmSync(acceptancePath(f.repo), { force: true });
  const recoverAfterMeta = accept(f.repo, f.keys);
  if (recoverAfterMeta.code !== 0) fail('c1b: восстановление записи после metadata-коммита', recoverAfterMeta.out.trim().slice(-2500));
  else {
    const again = recordOf(f.repo);
    if (!again || again.status !== 'accepted' || String(again.candidateCommit || '') === '') fail('c1b: запись восстановлена и названа', JSON.stringify(again && { status: again.status, candidate: again.candidateCommit }));
    else pass('c1b: запись восстановлена после metadata-коммита без ручного reset');
  }

  /* c3: чужой коммит, задевший каталог НЕпринятого задания, — по-прежнему отказ. */
  addTask(f.repo, '0002');
  commit(f.repo, 'task 0002: контракт');
  const hash2 = nodeAt(f.repo, 'task-hash.mjs', ['--task', 'docs/tasks/0002', '--write']);
  if (hash2.code !== 0) throw new Error('hash 0002: ' + hash2.out.trim());
  write(path.join(f.repo, 'docs', 'tasks', '0002', 'чужой.txt'), 'чужая правка\n');
  commit(f.repo, 'чужой коммит: правка каталога 0002');
  const foreign = accept(f.repo, f.keys, '0002');
  if (foreign.code === 0) fail('c3: чужой коммит в каталоге непринятого задания отклонён', 'exit=0');
  else if (!/задели пути задания/u.test(foreign.out)) fail('c3: отказ называет пути задания', foreign.out.trim().slice(-500));
  else pass('c3: чужой коммит в каталоге непринятого задания по-прежнему отказ');
} catch (error) {
  fail('фикстура', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(f.repo, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(f.keys, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed > 0) {
  console.log('');
  console.log('REACCEPT FAIL: ' + failed);
  process.exit(1);
}
console.log('');
console.log('REACCEPT OK');
