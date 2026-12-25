/*
 * W7 (0275): /workflow/api/tasks не должен блокировать event loop DSH.
 *
 * Дефект 0.9.45: readRepository синхронно обходил все задачи и protected-файлы
 * прямо в обработчике; на dsh-project-graph (673 задачи) замер дал 196.4 с.
 * Здесь большой синтетический репозиторий: 300 задач и 1 400 protected-файлов.
 * Старый код блокирует таймер на всё время обхода; исправленный — отдаёт доску
 * из worker/асинхронного конвейера, кэш инвалидируется изменением задачи.
 *
 * Тест намеренно не использует внутренние API кэша: только публичный
 * createWorkflowRuntime/createWebHandler и HTTP-ответ /api/tasks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createWorkflowRuntime, createWebHandler } from '../lib/api.js';

const TASKS = 300;
const FILES_PER_DIR = 200;
const DIRS = 7;
const PREFIX = 'TASKS NONBLOCKING FAIL: ';
const COLD_LIMIT_MS = 8000;
const LOOP_LIMIT_MS = 2000;
const WARM_LIMIT_MS = 1500;
const CHANGED_LIMIT_MS = 8000;

function git(root, args) {
  const result = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
  });
  if (result.error || result.status !== 0) {
    throw new Error('git ' + args.join(' ') + ': ' + (result.error ? result.error.message : (result.stderr || result.stdout || 'exit ' + result.status)));
  }
  return String(result.stdout || '').trim();
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-tasks-nonblocking-'));
  const dirs = [];
  for (let d = 0; d < DIRS; d += 1) {
    const dir = path.join(root, 'spec', 's' + d);
    dirs.push(dir);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < FILES_PER_DIR; i += 1) {
      fs.writeFileSync(path.join(dir, 'f-' + i + '.txt'), 'x\n');
    }
  }
  const protectedPaths = [];
  for (let d = 0; d < DIRS; d += 1) protectedPaths.push('spec/s' + d + '/**');
  for (let i = 1; i <= TASKS; i += 1) {
    const id = String(i).padStart(4, '0');
    const dir = path.join(root, 'docs', 'tasks', id);
    const meta = {
      id,
      version: 1,
      title: 'Задача ' + id,
      risk: 'low',
      created: '2026-12-25',
      owner: 'W7',
      executor: 'subagent:executor',
      acceptor: 'subagent:judge',
      issuedBy: { kind: 'agent', session: 'perf-fixture', model: 'unknown' },
      base: 'HEAD',
      criteria: 'criteria.json',
      allowedPaths: ['docs/tasks/' + id + '/**'],
      protectedPaths,
      redAllowDirty: [],
      hashExclude: [],
      securityReview: false,
      humanSignoff: false,
      followUps: [],
    };
    write(path.join(dir, 'task.md'), '# Задача ' + id + '\n\n<!-- TASK-META\n' + JSON.stringify(meta, null, 2) + '\n-->\n');
    write(path.join(dir, 'criteria.lock'), JSON.stringify({ version: 3, task: id, protected: [] }, null, 2) + '\n');
  }
  git(root, ['init', '-q']);
  git(root, ['add', '-A']);
  git(root, ['-c', 'user.name=W7', '-c', 'user.email=w7@example.invalid', 'commit', '-qm', 'perf fixture']);
  return root;
}

function makeRequest(url) {
  return {
    method: 'GET',
    url,
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  };
}

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    writableEnded: false,
    body: '',
    setHeader(key, value) { this.headers[String(key).toLowerCase()] = value; },
    end(body) { this.body = body === undefined ? '' : String(body); this.writableEnded = true; },
  };
}

async function call(handler, url) {
  const res = makeResponse();
  await handler(makeRequest(url), res);
  let json = null;
  try { json = JSON.parse(res.body); } catch { json = null; }
  return { status: res.statusCode, json, text: res.body };
}

async function measure(handler, url) {
  let last = performance.now();
  let maxGap = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  }, 20);
  const started = performance.now();
  let response;
  let error = null;
  try {
    response = await call(handler, url);
  } catch (caught) {
    error = caught;
  }
  const elapsedMs = performance.now() - started;
  clearInterval(timer);
  maxGap = Math.max(maxGap, performance.now() - last);
  if (error) throw error;
  return { response, elapsedMs, maxGap };
}

function boardSummary(response) {
  return {
    status: response.status,
    keys: Object.keys(response.json || {}).sort(),
    ids: (response.json && response.json.tasks ? response.json.tasks : []).map((task) => task.id).slice(0, 3),
    count: response.json && response.json.tasks ? response.json.tasks.length : -1,
  };
}

test('TASKS NONBLOCKING OK: /workflow/api/tasks не блокирует event loop, кэш и инвалидация', async () => {
  const root = makeFixture();
  const runtime = createWorkflowRuntime({ roots: [root] });
  const handler = createWebHandler(runtime);
  const url = '/workflow/api/tasks?root=' + encodeURIComponent(root);
  try {
    const cold = await measure(handler, url);
    assert.equal(cold.response.status, 200, PREFIX + 'GET /api/tasks: HTTP ' + cold.response.status);
    assert.ok(cold.response.json && Array.isArray(cold.response.json.tasks), PREFIX + 'в ответе нет tasks');
    assert.equal(cold.response.json.tasks.length, TASKS, PREFIX + 'ожидалось ' + TASKS + ' задач, получено ' + cold.response.json.tasks.length);
    assert.ok(cold.response.json.counts && typeof cold.response.json.counts === 'object', PREFIX + 'в ответе нет counts');
    assert.ok(Array.isArray(cold.response.json.skipped), PREFIX + 'в ответе нет skipped');
    assert.ok(cold.elapsedMs < COLD_LIMIT_MS, PREFIX + 'холодный /api/tasks ' + Math.round(cold.elapsedMs) + ' мс ≥ ' + COLD_LIMIT_MS + ' мс');
    assert.ok(cold.maxGap < LOOP_LIMIT_MS, PREFIX + 'event loop заблокирован на ' + Math.round(cold.maxGap) + ' мс при холодном /api/tasks (лимит ' + LOOP_LIMIT_MS + ' мс)');

    const warm = await measure(handler, url);
    assert.equal(warm.response.status, 200, PREFIX + 'повторный /api/tasks: HTTP ' + warm.response.status);
    assert.ok(warm.elapsedMs < WARM_LIMIT_MS, PREFIX + 'повторный /api/tasks ' + Math.round(warm.elapsedMs) + ' мс ≥ ' + WARM_LIMIT_MS + ' мс — кэша нет или он не работает');
    assert.deepEqual(boardSummary(warm.response), boardSummary(cold.response), PREFIX + 'повторный ответ изменил контракт/состав доски');

    const taskFile = path.join(root, 'docs', 'tasks', '0001', 'task.md');
    const before = fs.readFileSync(taskFile, 'utf8');
    const after = before.replace('"title": "Задача 0001"', '"title": "Задача 7777"');
    assert.notEqual(after, before, PREFIX + 'не удалось изменить title задачи 0001');
    fs.writeFileSync(taskFile, after, 'utf8');
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(taskFile, future, future);

    const changed = await measure(handler, url);
    assert.equal(changed.response.status, 200, PREFIX + 'после изменения задачи: HTTP ' + changed.response.status);
    const task = (changed.response.json.tasks || []).find((item) => item.id === '0001');
    assert.ok(task, PREFIX + 'задача 0001 исчезла из доски');
    assert.equal(task.title, 'Задача 7777', PREFIX + 'кэш не инвалидировался: title остался ' + JSON.stringify(task.title));
    assert.ok(changed.elapsedMs < CHANGED_LIMIT_MS, PREFIX + 'после изменения /api/tasks ' + Math.round(changed.elapsedMs) + ' мс ≥ ' + CHANGED_LIMIT_MS + ' мс');

    const warmAgain = await measure(handler, url);
    assert.ok(warmAgain.elapsedMs < WARM_LIMIT_MS, PREFIX + 'кэш не восстановился после изменения: ' + Math.round(warmAgain.elapsedMs) + ' мс');
    assert.equal((warmAgain.response.json.tasks || []).find((item) => item.id === '0001').title, 'Задача 7777');
    console.log('TASKS NONBLOCKING OK');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
