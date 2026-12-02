#!/usr/bin/env node
/*
 * 0244: свидетельство запуска приёмщика при корне задания вне разрешённых корней спавна.
 *
 * Дефект, найденный живой приёмкой 0240: задание живёт в пакете (subagent-workflow-v2),
 * а `project_graph_spawn` разрешён только для корней воркспейсов — запись запуска
 * узла judge лежит под хешем корня-воркспейса, а `findAcceptorLaunch` ищет её под
 * хешем корня ЗАДАНИЯ и получает `acceptor-not-launched`. Поэтому приёмка через
 * спавн узла невозможна, и приходится объявлять отклонение.
 *
 * Ожидание: если записи под корнем задания нет, поиск идёт по РОДИТЕЛЬСКИМ
 * каталогам (запуск узла всегда в каком-то корне-предке), первая совпавшая запись
 * по паре (childId, node) принимается; чужая сессия по-прежнему не проходит.
 *
 *   c1 — запись в родительском корне найдена (fallback), узел и childId совпали;
 *   c2 — чужой childId по-прежнему отказ;
 *   c3 — без записи вовсе — отказ acceptor-not-launched, а не исключение.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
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

const { findAcceptorLaunch } = await import(pathToFileURL(path.join(PKG, 'spec', 'scripts', 'lib', 'launch-evidence.mjs')).href);

const hash = (abs) => crypto.createHash('sha256').update(path.resolve(String(abs))).digest('hex').slice(0, 12);

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-acceptor-root-'));
const store = path.join(sandbox, 'store');
const workspace = path.join(sandbox, 'workspace');
const repo = path.join(workspace, 'pkg');
fs.mkdirSync(repo, { recursive: true });
const child = 'child-fallback-1';
const other = 'child-other-2';
const runDir = path.join(store, 'runs', hash(workspace));
fs.mkdirSync(runDir, { recursive: true });
const record = (childId, runId) => ({
  v: 1, runId, at: '2026-12-02T20:00:00.000+03:00', root: workspace, task: null,
  node: 'judge', childId, provider: 'test', model: 'model-x', depth: 1, state: 'started',
});
fs.writeFileSync(path.join(runDir, 'launches.jsonl'), [
  JSON.stringify(record(child, 'run-child-1')),
  JSON.stringify(record(other, 'run-other-2')),
  JSON.stringify({ v: 1, runId: 'run-child-1', at: '2026-12-02T20:00:01.000+03:00', state: 'settled', ok: true }),
].join('\n') + '\n');

/* c1: корень задания — пакет внутри воркспейса; запись только под корнем-воркспейсом. */
try {
  const found = findAcceptorLaunch({ root: repo, sessionId: child, node: 'judge', store });
  if (found.ok === true && found.record && found.record.childId === child && found.record.node === 'judge') {
    pass('c1: запись запуска найдена в родительском корне');
  } else {
    fail('c1: запись запуска найдена в родительском корне', JSON.stringify({ ok: found.ok, code: found.code, message: found.message }).slice(0, 260));
  }
} catch (error) {
  fail('c1: запись запуска найдена в родительском корне', error && error.message ? error.message : String(error));
}

/* c2: чужая сессия не проходит даже при fallback. */
try {
  const found = findAcceptorLaunch({ root: repo, sessionId: 'child-unknown-9', node: 'judge', store });
  if (found.ok === false) pass('c2: чужая сессия не проходит');
  else fail('c2: чужая сессия не проходит', 'ok=true, ожидался отказ');
} catch (error) {
  fail('c2: чужая сессия не проходит', error && error.message ? error.message : String(error));
}

/* c3: без записи — структурный отказ, а не исключение. */
try {
  const found = findAcceptorLaunch({ root: repo, sessionId: child, node: 'reviewer-1', store });
  if (found.ok === false && typeof found.code === 'string' && found.code !== '') pass('c3: узел без записи получает отказ');
  else fail('c3: узел без записи получает отказ', JSON.stringify({ ok: found.ok, code: found.code }).slice(0, 160));
} catch (error) {
  fail('c3: узел без записи получает отказ', error && error.message ? error.message : String(error));
}

try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }

if (failed > 0) { console.log(''); console.log('ACCEPTOR-ROOT-FALLBACK FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('ACCEPTOR-ROOT-FALLBACK OK');
