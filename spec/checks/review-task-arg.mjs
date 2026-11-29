#!/usr/bin/env node
/*
 * 0202: check-review понимает --task без --file.
 *
 * Письмо structure--14 (п.1): рецепт в задании называет --task, а CLI требовал
 * --file и выходил с кодом 2 «нужен --file». Ревьюер тратил круг на выяснение
 * аргументов. Здесь проверяется приёмочное поведение:
 *   c1 — --task <каталог задания> достаточно: review.json ищется в каталоге,
 *        привязка и квитанция проверяются по тому же каталогу; JSON-режим тот же;
 *        нет review.json в каталоге — код 2 и имя файла в сообщении;
 *        нет аргументов — код 2.
 *
 * Вне пакета — SKIP (конвенция deployed-copy).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec'))) {
  console.log('SKIP: проверка пакета вне пакета');
  process.exit(0);
}

let bad = 0;
function fail(tag, message) { bad += 1; console.log('FAIL ' + tag + ': ' + message); }

function run(cmd, args, cwd) {
  const r = spawnSyncPipeFree(cmd, args, { cwd, encoding: 'utf8', timeout: 300000 });
  return { code: r.status, out: String(r.stdout || '') + String(r.stderr || '') };
}
function git(cwd, args) { return run('git', ['-C', cwd, ...args], cwd); }
function write(file, text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(src, dst);
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}

function taskBody(id) {
  const meta = {
    id, version: 1, title: 'т', risk: 'low', created: '2026-11-30', owner: 'a',
    executor: 'subagent:executor', acceptor: 'subagent:judge',
    issuedBy: { kind: 'agent', session: 's', model: 'm' }, base: 'HEAD', criteria: 'criteria.json',
    allowedPaths: ['docs/tasks/' + id + '/**'], protectedPaths: [],
    redAllowDirty: ['docs/tasks/' + id + '/**'], hashExclude: [], decisions: [],
  };
  return ['# Задание ' + id, '', '<!-- TASK-META', JSON.stringify(meta, null, 2), '-->', '',
    '## Цель', '', 'x', '', '## Что не входит', '', 'x.', '', '## Инварианты', '', '1. x.', '',
    '## Границы знания', '', '1. x.', '', '## Среда', '', 'node.', '',
    '<!-- CRITERIA:BEGIN -->', '## Критерии приёмки', '', '| ID | Проверка | Ожидание |', '| --- | --- | --- |',
    '| C1 | node -e "process.exit(0)" | ok |', '<!-- CRITERIA:END -->', '', '## Отчёт', '', '1. x.', '', '## Коммит', '', 'x.', ''].join('\n');
}

/* Фикстура: движок, задание 0001 с замком контракта. */
function makeRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-review-task-'));
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'p@l']);
  git(repo, ['config', 'user.name', 'p']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  copyTree(path.join(PKG, 'spec'), path.join(repo, 'docs', 'subagent-workflow'));
  const dir = path.join(repo, 'docs', 'tasks', '0001');
  write(path.join(dir, 'task.md'), taskBody('0001'));
  const criteria = {
    task: '0001',
    setup: [],
    teardown: [],
    redExpect: { mustFail: [], mustPass: ['C1'], reasons: {}, noRed: { reason: 'фикстура REVIEW-TASK' } },
    criteria: [{ id: 'C1', title: 't', command: 'node -e "process.exit(0)"', covers: ['docs/tasks/0001/**'], expect: { exitCode: 0 }, tags: ['fast'] }],
  };
  write(path.join(dir, 'criteria.json'), JSON.stringify(criteria, null, 2) + '\n');
  /* Каталог второго задания — без review.json: проверяется отказ с кодом 2. */
  write(path.join(repo, 'docs', 'tasks', '0002', 'task.md'), taskBody('0002'));
  write(path.join(repo, 'docs', 'tasks', '0002', 'criteria.json'), JSON.stringify({ ...criteria, task: '0002' }, null, 2) + '\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'contract']);
  run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', 'task-hash.mjs'), '--task', 'docs/tasks/0001', '--repo', repo, '--write'], repo);
  return { repo, dir };
}

function cli(repo, args) {
  return run(process.execPath, [path.join(repo, 'docs', 'subagent-workflow', 'scripts', 'check-review.mjs'), ...args], repo);
}

const f = makeRepo();
try {
  const lock = JSON.parse(fs.readFileSync(path.join(f.dir, 'criteria.lock'), 'utf8'));
  fs.writeFileSync(path.join(f.dir, 'review.json'), JSON.stringify({
    decision: 'accepted',
    contractCommit: String(lock.contractCommit),
    taskFileSha256: String(lock.taskFileSha256),
    remarks: [],
  }, null, 2) + '\n');

  /* 1. Только --task: файл ищется в каталоге задания. */
  const taskRun = cli(f.repo, ['--task', 'docs/tasks/0001']);
  if (taskRun.code !== 0) fail('c1', '--task без --file отклонён (exit ' + taskRun.code + '): ' + taskRun.out.trim().slice(-400));
  else {
    if (!/check-review: ок/u.test(taskRun.out)) fail('c1', 'нет подтверждения: ' + taskRun.out.trim().slice(-300));
    if (!/releaseReady=true/u.test(taskRun.out)) fail('c1', 'не назван releaseReady: ' + taskRun.out.trim().slice(-300));
  }

  /* 2. JSON-режим по --task. */
  const jsonRun = cli(f.repo, ['--task', 'docs/tasks/0001', '--json']);
  if (jsonRun.code !== 0) fail('c1', 'JSON по --task отказал: ' + jsonRun.out.trim().slice(-300));
  else {
    let parsed = null;
    try { parsed = JSON.parse(jsonRun.out); } catch { parsed = null; }
    if (!parsed) fail('c1', 'JSON-ответ не разобрался');
    else if (parsed.ok !== true || parsed.releaseReady !== true) fail('c1', 'JSON: ok=' + parsed.ok + ' releaseReady=' + parsed.releaseReady);
  }

  /* 3. Нет review.json в каталоге — код 2 и имя файла в сообщении. */
  const missingRun = cli(f.repo, ['--task', 'docs/tasks/0002']);
  if (missingRun.code !== 2) fail('c1', 'каталог без review.json: код ' + missingRun.code + ' вместо 2');
  if (!/review\.json/u.test(missingRun.out)) fail('c1', 'отказ не называет review.json: ' + missingRun.out.trim().slice(-300));

  /* 4. Нет аргументов — код 2. */
  const noArgRun = cli(f.repo, []);
  if (noArgRun.code !== 2) fail('c1', 'без аргументов: код ' + noArgRun.code + ' вместо 2');
} finally { fs.rmSync(f.repo, { recursive: true, force: true }); }

if (bad === 0) console.log('REVIEW-TASK OK c1');
process.exit(bad === 0 ? 0 : 1);
