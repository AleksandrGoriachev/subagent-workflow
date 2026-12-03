#!/usr/bin/env node
/*
 * 0146 (2.6.111): доказательство красного из red.json, когда в журнале ворот
 * строки red нет.
 *
 * Случай: задача сдана с task-red --at-contract — красный прогон шёл во
 * временном worktree, строка журнала осталась там, в задании лежит только
 * red.json. Раньше evidence строился лишь из gates.jsonl, и такой гейт
 * считался непокрытым: C5 «гейты без успешного доказательства: red», тень
 * движка расходилась с приёмкой, selftest (шаг SHADOW) краснел.
 *
 * c1: реальная конвертация задачи 0144 даёт evidence red (exit 0, red-proven);
 * c2 (негатив): red.json без redProven=true успешного доказательства не даёт.
 *
 * Вне пакета — SKIP (конвенция deployed-copy).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convertToWorkspace } from '../scripts/facts-convert.mjs';
import { evaluateGates } from '../lib/policy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');

if (!fs.existsSync(path.join(PKG, 'spec'))) {
  console.log('SKIP: проверка пакета вне пакета');
  process.exit(0);
}

/*
 * Ключ фактов ищется по ОСНОВНОМУ дереву репозитория, а не по имени текущего
 * каталога: preflight красного идёт во временном worktree (`wf-red-contract-…`),
 * и путь ~/.wf-keys/<basename> там не существует — mustPass падал не по делу.
 */
function factsKeyPath() {
  let base = path.basename(PKG);
  try {
    const common = execFileSync('git', ['-C', PKG, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
    if (common !== '') base = path.basename(path.dirname(common));
  } catch { /* не git — остаёмся на basename */ }
  const file = path.join(os.homedir(), '.wf-keys', base, 'agent-facts.key.pem');
  return fs.existsSync(file) ? file : undefined;
}

const FACTS_KEY = factsKeyPath();

function convert(taskDir, workspace) {
  const options = { force: true, repoRoot: PKG };
  if (FACTS_KEY) options.factsKey = FACTS_KEY;
  return convertToWorkspace(taskDir, workspace, options);
}

function rowsOf(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line));
}

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wf-red-evidence-'));
}

/* c1: у задачи 0144 журнал без строки red, доказательство — в red.json. */
function c1() {
  const workspace = tempWorkspace();
  try {
    const result = convert(path.join(PKG, 'docs', 'tasks', '0144'), workspace);
    if (!result.ok) throw new Error('конвертация не удалась: ' + (result.problems || []).join('; '));
    const rows = rowsOf(result.file);
    const red = rows.filter((row) => row.kind === 'evidence' && row.gate === 'red');
    if (red.length !== 1) throw new Error('ожидалась одна строка evidence red, получено ' + red.length);
    if (red[0].exit !== 0) throw new Error('evidence red не успешный: exit=' + red[0].exit);
    if (red[0].verdict !== 'red-proven') throw new Error('verdict=' + red[0].verdict + ', ожидался red-proven');
    console.log('RED-EVIDENCE OK c1');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

/* c2: без redProven=true успешного доказательства нет. */
function c2() {
  const workspace = tempWorkspace();
  const taskDir = path.join(workspace, 'docs', 'tasks', '9001');
  try {
    fs.mkdirSync(taskDir, { recursive: true });
    const meta = {
      id: '9001', version: 1, title: 'фикстура', risk: 'low', owner: 'probe', executor: 'agent',
      acceptor: 'agent', issuedBy: { kind: 'agent', session: 's' }, base: 'HEAD', criteria: 'criteria.json',
      allowedPaths: ['src/**'], protectedPaths: [], hashExclude: [], decisions: [],
      resultShape: { artifact: 'x', format: 'x', criterion: 'C1' }, securityReview: false, humanSignoff: false, followUps: [],
    };
    fs.writeFileSync(path.join(taskDir, 'task.md'), '# t\n\n<!-- TASK-META\n' + JSON.stringify(meta, null, 2) + '\n-->\n\n## Цель\n\nфикстура\n');
    fs.writeFileSync(path.join(taskDir, 'criteria.json'), JSON.stringify({ task: '9001', criteria: [{ id: 'C1', title: 'p', command: 'node -e "process.exit(0)"', expect: { exitCode: 0 } }] }, null, 2));
    fs.writeFileSync(path.join(taskDir, 'gates.jsonl'), JSON.stringify({ kind: 'verify', verdict: 'passed', exitSummary: 'exit=0; failed=0/1' }) + '\n');
    fs.writeFileSync(path.join(taskDir, 'red.json'), JSON.stringify({ redProven: false, redExpectation: { ok: true } }, null, 2));
    fs.writeFileSync(path.join(taskDir, 'verify.json'), JSON.stringify({ allPassed: true, changedPaths: [], criteriaSha256: 'a'.repeat(64), headSha: 'b'.repeat(40) }, null, 2));
    fs.writeFileSync(path.join(taskDir, 'acceptance.json'), JSON.stringify({ status: 'accepted', task: '9001', risk: 'low', criteriaSha256: 'a'.repeat(64), candidateCommit: 'b'.repeat(40), worktreeDigest: 'c'.repeat(64), issuedAt: '2026-11-25T00:00:00Z' }, null, 2));
    const result = convert(taskDir, workspace);
    if (!result.ok) throw new Error('конвертация не удалась: ' + (result.problems || []).join('; '));
    const rows = rowsOf(result.file);
    const red = rows.filter((row) => row.kind === 'evidence' && row.gate === 'red');
    if (red.length !== 0) throw new Error('без redProven появилась строка evidence red: ' + JSON.stringify(red[0]));
    const gates = evaluateGates(rows.filter((row) => row.kind === 'evidence'), ['red', 'verify'], true);
    if (gates.status !== 'fail') throw new Error('C5 не отказал без доказательства красного: ' + gates.status);
    if (!String(gates.detail || '').includes('red')) throw new Error('в отказе не назван гейт: ' + gates.detail);
    console.log('RED-EVIDENCE OK c2');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

/*
 * 0249: осознанный отказ от красного (noRed, risk=low) — тоже достижение гейта red.
 * Раньше строка журнала verdict=red-noRed давала exit=1, и тень движка расходилась
 * с приёмкой на задачах, где чинится сама проверка (0248). Отказ обязан быть
 * подтверждён: risk=low, redKind=noRed, непустая причина, redExpectation не провален.
 */
function noRedFixture(risk, red) {
  const workspace = tempWorkspace();
  const taskDir = path.join(workspace, 'docs', 'tasks', '9002');
  fs.mkdirSync(taskDir, { recursive: true });
  const meta = {
    id: '9002', version: 1, title: 'фикстура noRed', risk, owner: 'probe', executor: 'agent',
    acceptor: 'agent', issuedBy: { kind: 'agent', session: 's' }, base: 'HEAD', criteria: 'criteria.json',
    allowedPaths: ['src/**'], protectedPaths: [], hashExclude: [], decisions: [],
    resultShape: { artifact: 'x', format: 'x', criterion: 'C1' }, securityReview: false, humanSignoff: false, followUps: [],
  };
  fs.writeFileSync(path.join(taskDir, 'task.md'), '# t\n\n<!-- TASK-META\n' + JSON.stringify(meta, null, 2) + '\n-->\n\n## Цель\n\nфикстура\n');
  fs.writeFileSync(path.join(taskDir, 'criteria.json'), JSON.stringify({ task: '9002', criteria: [{ id: 'C1', title: 'p', command: 'node -e "process.exit(0)"', expect: { exitCode: 0 } }] }, null, 2));
  fs.writeFileSync(path.join(taskDir, 'gates.jsonl'), JSON.stringify({ kind: 'red', verdict: 'red-noRed' }) + '\n' + JSON.stringify({ kind: 'verify', verdict: 'passed', exitSummary: 'exit=0; failed=0/1' }) + '\n');
  fs.writeFileSync(path.join(taskDir, 'red.json'), JSON.stringify(red, null, 2));
  fs.writeFileSync(path.join(taskDir, 'verify.json'), JSON.stringify({ allPassed: true, changedPaths: [], criteriaSha256: 'a'.repeat(64), headSha: 'b'.repeat(40) }, null, 2));
  fs.writeFileSync(path.join(taskDir, 'acceptance.json'), JSON.stringify({ status: 'accepted', task: '9002', risk, criteriaSha256: 'a'.repeat(64), candidateCommit: 'b'.repeat(40), worktreeDigest: 'c'.repeat(64), issuedAt: '2026-11-25T00:00:00Z' }, null, 2));
  return { workspace, taskDir };
}

const GOOD_NORED = {
  redProven: true,
  redKind: 'noRed',
  noRed: { reason: 'правка в самой проверке: критерий и есть исправляемая проверка' },
  redExpectation: { ok: true, mustFail: [], mustPass: ['C1'] },
};

/* c3: noRed при risk=low и подтверждённой причине — гейт red достигнут. */
function c3() {
  const { workspace, taskDir } = noRedFixture('low', GOOD_NORED);
  try {
    const result = convert(taskDir, workspace);
    if (!result.ok) throw new Error('конвертация не удалась: ' + (result.problems || []).join('; '));
    const rows = rowsOf(result.file);
    const red = rows.filter((row) => row.kind === 'evidence' && row.gate === 'red');
    if (red.length !== 1) throw new Error('ожидалась одна строка evidence red, получено ' + red.length);
    if (red[0].exit !== 0) throw new Error('noRed не зачтен как достижение: exit=' + red[0].exit + ', verdict=' + red[0].verdict);
    if (red[0].verdict !== 'red-noRed') throw new Error('verdict=' + red[0].verdict + ', ожидался red-noRed');
    const gates = evaluateGates(rows.filter((row) => row.kind === 'evidence'), ['red', 'verify'], true);
    if (gates.status !== 'pass') throw new Error('C5 не принял noRed: ' + gates.status + ' — ' + gates.detail);
    console.log('RED-EVIDENCE OK c3');
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

/* c4 (негатив): noRed при risk=medium или без причины — не достижение. */
function c4() {
  const bad = [
    ['risk=medium', 'medium', GOOD_NORED],
    ['без причины', 'low', { ...GOOD_NORED, noRed: { reason: '   ' } }],
    ['redExpectation провален', 'low', { ...GOOD_NORED, redExpectation: { ok: false } }],
  ];
  for (const [name, risk, red] of bad) {
    const { workspace, taskDir } = noRedFixture(risk, red);
    try {
      const result = convert(taskDir, workspace);
      if (!result.ok) throw new Error(name + ': конвертация не удалась: ' + (result.problems || []).join('; '));
      const rows = rowsOf(result.file);
      const redRows = rows.filter((row) => row.kind === 'evidence' && row.gate === 'red');
      if (redRows.length !== 1) throw new Error(name + ': ожидалась одна строка evidence red, получено ' + redRows.length);
      if (redRows[0].exit !== 1) throw new Error(name + ': noRed зачтен неправомерно (exit=' + redRows[0].exit + ')');
      const gates = evaluateGates(rows.filter((row) => row.kind === 'evidence'), ['red', 'verify'], true);
      if (gates.status !== 'fail') throw new Error(name + ': C5 не отказал: ' + gates.status);
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }
  console.log('RED-EVIDENCE OK c4');
}

const table = { c1, c2, c3, c4 };
const which = process.argv[2];
if (!table[which]) {
  console.log('usage: node spec/checks/red-evidence.mjs c1|c2|c3|c4');
  process.exit(2);
}
try {
  table[which]();
} catch (error) {
  console.log('RED-EVIDENCE FAIL ' + which + ': ' + (error && error.message ? error.message : error));
  process.exit(1);
}
