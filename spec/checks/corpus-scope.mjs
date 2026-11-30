#!/usr/bin/env node
/*
 * 0207: CORPUS применим только там, где есть корпус фактов, и отказ движка объясним.
 *
 * Письмо structure--15: в развёрнутой копии 2.8.0 selftest красный на пяти
 * «закреплённых» заданиях, хотя их записи приёмки современные и валидные; в
 * воркспейсе нет docs/facts для этих id — CORPUS оценивает факты, а не записи.
 * Второй дефект: evaluateWorkspaceTask возвращал verdict 'rejected' без списка
 * причин (problems отсутствовал), поэтому «расходятся: 0004, …» нельзя было
 * разобрать по существу.
 *
 *   c1 — corpusStatus различает «корпуса нет» (не применимо, названы отсутствующие
 *        файлы фактов) и «корпус есть»;
 *   c2 — отказ движка несёт problems: список проваленных ограничений с detail;
 *        без файла фактов причина называется явно.
 *
 * Вне пакета — SKIP (конвенция deployed-copy).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'engine.mjs'))) {
  console.log('SKIP: проверка пакета вне пакета');
  process.exit(0);
}

let bad = 0;
function fail(tag, message) { bad += 1; console.log('FAIL ' + tag + ': ' + message); }

const engine = await import(pathToFileURL(path.join(HERE, '..', 'engine.mjs')).href);
const CORPUS = ['0004', '0030', '0061', '0074', '0076'];

function makeWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-corpus-scope-'));
  fs.mkdirSync(path.join(dir, 'docs', 'tasks', '0004'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'tasks', '0004', 'acceptance.json'), JSON.stringify({ version: 6, status: 'accepted' }));
  return dir;
}

/* c1: применимость корпуса. */
if (typeof engine.corpusStatus !== 'function') {
  fail('c1', 'corpusStatus не экспортируется движком');
} else {
  const dir = makeWorkspace();
  try {
    const empty = engine.corpusStatus(dir, CORPUS);
    if (empty.applicable !== false) fail('c1', 'без docs/facts корпус признан применимым');
    if (!Array.isArray(empty.missing) || empty.missing.length !== CORPUS.length) fail('c1', 'не названы отсутствующие файлы фактов: ' + JSON.stringify(empty.missing));
    const first = engine.corpusStatus(dir);
    if (first.applicable !== false) fail('c1', 'список по умолчанию не совпал с пятью закреплёнными заданиями');

    fs.mkdirSync(path.join(dir, 'docs', 'facts'), { recursive: true });
    for (const id of CORPUS) fs.writeFileSync(path.join(dir, 'docs', 'facts', id + '.jsonl'), '');
    const full = engine.corpusStatus(dir, CORPUS);
    if (full.applicable !== true) fail('c1', 'при наличии всех файлов фактов корпус не применим');
    if (Array.isArray(full.missing) && full.missing.length > 0) fail('c1', 'применимый корпус перечисляет отсутствующие файлы: ' + full.missing.join(', '));
    if (bad === 0) console.log('PASS c1: корпус отличается от его отсутствия и называет пробелы');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/* c2: отказ движка объясним. */
try {
  const dir = makeWorkspace();
  try {
    const result = engine.evaluateWorkspaceTask(dir, '0004', { acceptors: [] });
    if (result.verdict !== 'rejected') fail('c2', 'без фактов движок не отказал: ' + result.verdict);
    if (!Array.isArray(result.problems)) fail('c2', 'problems не массив: ' + JSON.stringify(result.problems));
    else {
      if (result.problems.length === 0) fail('c2', 'проблемы отказа не названы');
      const text = result.problems.join(' | ');
      if (!/факт/u.test(text)) fail('c2', 'причина не называет файл фактов: ' + text.slice(0, 300));
      if (!result.problems.every((line) => /^C\d+/u.test(line))) fail('c2', 'проблема не названа своим ограничением: ' + text.slice(0, 300));
    }
    if (bad === 0) console.log('PASS c2: отказ движка называет ограничение и причину');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
} catch (error) {
  fail('c2', 'движок бросил: ' + (error && error.message ? error.message : String(error)));
}

if (bad === 0) console.log('CORPUS-SCOPE OK');
process.exit(bad === 0 ? 0 : 1);
