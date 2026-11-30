#!/usr/bin/env node
/*
 * 0221: матрица решения по ЗАПИСИ СПАВНА (чистые функции, без фикстуры).
 *
 * Сквозной сценарий живёт в spec/checks/executor-spawn.mjs; здесь быстро проверяется
 * само решение: отсутствие записи, off/warn/fail, чужой узел, сессия постановщика,
 * неподтверждённый журнал и недоступный журнал (note, не отказ).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'SPEC.md'))) {
  console.log('SKIP: проверка относится к пакету (spec/checks), а не к развёрнутой копии');
  process.exit(0);
}

let failed = 0;
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => { failed += 1; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); };

const mod = await import(pathToFileURL(path.join(PKG, 'spec', 'scripts', 'lib', 'executor-spawn.mjs')).href).catch(() => null);
if (!mod || typeof mod.evaluateExecutorSpawn !== 'function') {
  console.log('FAIL c1 — lib/executor-spawn.mjs не экспортирует evaluateExecutorSpawn');
  console.log('');
  console.log('EXECUTOR-RUN FAIL: 1');
  process.exit(1);
}

const meta = { id: '0001', executor: 'subagent:executor' };
const record = { issuedBy: { session: 'issuer-session' } };
const spawnOk = { childId: 'child-1', node: 'executor', declared: 'subagent:executor', at: 'x', journal: { checked: true, ok: true } };
const run = (spawn, extra) => mod.evaluateExecutorSpawn(spawn, { meta, record, verifySession: 'session-verify', policy: 'fail', ...(extra || {}) });

const none = run(null, { policy: 'warn' });
if (none.level !== 'warn' || none.problems.length === 0) fail('c1: без записи при warn', JSON.stringify(none));
const noneFail = run(null);
if (noneFail.level !== 'fail' || noneFail.problems.length === 0) fail('c1: без записи при fail', JSON.stringify(noneFail));
else if (!/task-spawn/u.test(noneFail.problems.join(' '))) fail('c1: отказ называет task-spawn', noneFail.problems.join(' '));
const off = run(null, { policy: 'off' });
if (off.problems.length !== 0) fail('c1: off не молчит', JSON.stringify(off.problems));
const ok = run(spawnOk);
if (ok.problems.length !== 0) fail('c1: законная запись отклонена', JSON.stringify(ok));
const wrongNode = run({ ...spawnOk, node: 'worker' });
if (wrongNode.problems.length === 0) fail('c1: расхождение узла не поймано');
const selfVerify = run({ ...spawnOk, childId: 'session-verify' });
if (selfVerify.problems.length === 0) fail('c1: сессия verify не поймана');
else if (!/постановщика/u.test(selfVerify.problems.join(' '))) fail('c1: отказ называет постановщика', selfVerify.problems.join(' '));
const selfIssuer = run({ ...spawnOk, childId: 'issuer-session' });
if (selfIssuer.problems.length === 0) fail('c1: сессия постановщика (issuedBy) не поймана');
const badJournal = run({ ...spawnOk, journal: { checked: true, ok: false, reason: 'childId не найден' } });
if (badJournal.problems.length === 0) fail('c1: неподтверждённый журнал не поймал');
const noJournal = run({ ...spawnOk, journal: { checked: false, reason: 'журнал недоступен' } });
if (noJournal.problems.length !== 0) fail('c1: недоступный журнал стал отказом', JSON.stringify(noJournal));
else if (noJournal.notes.length === 0) fail('c1: недоступный журнал не назван в notes');
if (failed === 0) pass('c1: решение — запись, off/warn/fail, узел, постановщик, журнал');

if (failed > 0) { console.log(''); console.log('EXECUTOR-RUN FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('EXECUTOR-RUN OK');
