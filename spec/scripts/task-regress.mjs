#!/usr/bin/env node
/*
 * Regress (2.3.0, уточнён в 2.3.1): принятые задания перезапускаются на текущем HEAD.
 *
 * Приёмка проверяет задачу один раз. Если общий код позже ломает проверку закрытой
 * задачи, об этом никто не узнаёт до следующего перевыпуска: «зелёный» гниёт.
 * Этот шаг ничего не принимает и не пишет в артефакты задачи.
 *
 * Регресс (код сломался) и долг провенанса (красного не было) — разные вещи:
 *   regressed            — критерий падает                                -> fail
 *   unproven-violation   — medium/high без красного / low без обхода     -> fail
 *   unproven-lawful      — low + записанный allowMissingRed              -> warn
 *   untrusted            — запись v4+ не проверяется ключом              -> fail
 *   legacy               — запись v1–v3: машинно не проверяется          -> warn/строка
 *   error                — запись/прогон не разбирается                  -> fail
 *
 *   node scripts/task-regress.mjs --repo . [--task docs/tasks/0001] [--strict] [--json]
 *   node scripts/task-regress.mjs --repo . --baseline regress.baseline.json
 *   node scripts/task-regress.mjs --repo . --write-baseline regress.baseline.json
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  parseArgv, readTask, loadConfig, exists, writeJson, relPosix,
  runCommand, evaluateExpectation, isManual, formatMs, headCommit, matchesAny, toPosix,
} from './lib/common.mjs';
import { loadAcceptors, verifyRecord } from './sign.mjs';
import {
  classifyAcceptance, loadBaseline, baselineEntry, isExpired, baselineCandidates, shouldFail,
  parseAllowlist, allowlistCandidates, applyAllowlistToResults, analyzeAllowlist, ALLOWLIST_PROJECT_PATH,
} from './lib/regress.mjs';
import { createRunTmp } from './lib/common/run-tmp.mjs';

const argv = parseArgv(process.argv.slice(2));
if (argv.help) {
  console.log('Usage: node task-regress.mjs --repo <dir> [--task <dir>] [--strict] [--json] [--out <file>]');
  console.log('       [--baseline <file>] [--write-baseline <file>] [--include-violations] [--timeout <ms>]');
  console.log('       [--allowlist <file>] [--changed "<a,b>" | --changed-file <file>] [--budget-ms <ms>]');
  console.log('--changed/--changed-file: только задания, чьи covers пересекают пути (режим приёмки).');
  console.log('--budget-ms: не начинать задание после исчерпания бюджета; не прогнанные попадут в отчёт.');
  console.log('Перезапускает критерии принятых заданий; ничего не принимает и не пишет в задачи.');
  console.log('--allowlist: известные провалы критериев (по умолчанию ' + ALLOWLIST_PROJECT_PATH + ').');
  console.log('  Порядок: --allowlist → workflow.config.json → regress.allowlist → проект → docs/tasks/<id>/regress.allowlist.json.');
  console.log('--strict: unproven-lawful и просроченный baseline тоже дают exit 1.');
  console.log('--include-violations: писать в baseline и unproven-violation (по умолчанию — только законный долг).');
  process.exit(0);
}

const repo = path.resolve(argv.repo || process.cwd());
const runTmp = createRunTmp('wf-task-regress-');
const config = loadConfig(repo);
const tasksRoot = path.resolve(repo, String(config.tasksDir || 'docs/tasks'));
const timeoutMs = Number(argv.timeout || 300000);
/* 0198: режим приёмки — только затронутые задания и бюджет шага. */
const changed = readChangedPaths(argv, repo);
const budgetMs = Number(argv['budget-ms']) > 0 ? Math.floor(Number(argv['budget-ms'])) : 0;
const strict = Boolean(argv.strict);
const keysFile = path.resolve(repo, String(config.keysFile));

if (!exists(keysFile)) {
  console.error('task-regress: нет acceptors.json: ' + keysFile);
  process.exit(1);
}
const acceptors = loadAcceptors(keysFile);

/*
 * Проектный allowlist (2.6.82): известный провал критерия не выдаётся за регресс,
 * но и не исчезает — попадает в отчёт как allowed с причиной и сроком.
 * Порядок источников: --allowlist → config regress.allowlist → проект → legacy
 * docs/tasks/<id>/regress.allowlist.json (у каждой задачи свой).
 */
const allowlistState = {
  global: null,
  source: null,
  files: [],
  problems: [],
};

function loadAllowlistFrom(file, source) {
  const parsed = parseAllowlist(fs.readFileSync(file, 'utf8'), source);
  allowlistState.files.push({ file: relPosix(repo, file), source, entries: parsed.entries.length });
  for (const problem of parsed.problems) allowlistState.problems.push(source + ': ' + problem);
  if (parsed.fatal) {
    console.error('task-regress: allowlist не разобран (' + relPosix(repo, file) + '): ' + parsed.problems.join('; '));
    process.exit(1);
  }
  return parsed;
}

(function resolveGlobalAllowlist() {
  const configured = config.regress && typeof config.regress === 'object' ? config.regress.allowlist : undefined;
  const candidates = allowlistCandidates({ repo, argvAllowlist: argv.allowlist, configAllowlist: configured });
  for (const candidate of candidates) {
    if (!exists(candidate.file)) {
      if (candidate.required) {
        console.error('task-regress: allowlist не найден (' + candidate.source + '): ' + relPosix(repo, candidate.file));
        process.exit(1);
      }
      continue;
    }
    allowlistState.global = loadAllowlistFrom(candidate.file, candidate.source);
    allowlistState.source = candidate.source;
    break;
  }
})();

const legacyAllowlists = new Map();

/** Allowlist для конкретной задачи: глобальный файл, иначе legacy в каталоге задачи. */
function allowlistForTask(taskDir, taskId, criteriaIds) {
  if (allowlistState.global) {
    for (const entry of allowlistState.global.entries) {
      if (entry.task !== taskId) continue;
      for (const criterion of entry.criteria) {
        if (!criteriaIds.includes(criterion)) {
          allowlistState.problems.push('allowlist: ' + taskId + '/' + criterion + ' — такого критерия нет в criteria.json задания');
        }
      }
    }
    return allowlistState.global;
  }
  const legacy = path.join(taskDir, 'regress.allowlist.json');
  if (!exists(legacy)) return null;
  if (!legacyAllowlists.has(legacy)) legacyAllowlists.set(legacy, loadAllowlistFrom(legacy, 'legacy задачи ' + taskId));
  return legacyAllowlists.get(legacy);
}

function readRecord(file) {
  const buffer = fs.readFileSync(file);
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return JSON.parse(buffer.subarray(2).toString('utf16le'));
  return JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
}

/* 0198: пути кандидата — аргументом или файлом; нормализуем в posix сразу. */
function readChangedPaths(args, root) {
  const out = new Set();
  const split = (value) => String(value).split(/[;,\r\n]+/u).map((item) => item.trim()).filter(Boolean);
  for (const key of ['changed', 'changed-paths']) {
    const value = args[key];
    if (typeof value === 'string' && value.trim() !== '') for (const item of split(value)) out.add(toPosix(item));
  }
  const fileArg = typeof args['changed-file'] === 'string' ? args['changed-file'].trim() : '';
  if (fileArg !== '') {
    const file = path.resolve(root, fileArg);
    if (!exists(file)) {
      console.error('task-regress: нет файла изменённых путей: ' + file);
      process.exit(1);
    }
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/u)) {
      const value = line.trim();
      if (value !== '' && !value.startsWith('#')) out.add(toPosix(value));
    }
  }
  return [...out];
}

/* 0198: covers задания пересекают хотя бы один путь кандидата. */
function coversChangedPath(taskDir) {
  try {
    const { criteria } = readTask(taskDir);
    return criteria.criteria.some((criterion) => {
      const covers = Array.isArray(criterion.covers) ? criterion.covers.map(String) : [];
      const patterns = [];
      for (const cover of covers) {
        patterns.push(cover);
        if (!cover.endsWith('/**')) patterns.push(cover.replace(/\/$/u, '') + '/**');
      }
      return changed.some((file) => matchesAny(file, patterns));
    });
  } catch {
    /* Битое задание не прячем: оно попадёт в прогон и в отчёт. */
    return true;
  }
}

function taskDirs() {
  if (argv.task) return [path.resolve(String(argv.task))];
  let names = [];
  try {
    names = fs.readdirSync(tasksRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch { names = []; }
  const dirs = names
    .map((name) => path.join(tasksRoot, name))
    .filter((dir) => exists(path.join(dir, 'acceptance.json')) && exists(path.join(dir, 'task.md')));
  if (changed.length === 0) return dirs;
  return dirs.filter((dir) => coversChangedPath(dir));
}

async function regressTask(taskDir, allowlistForTask) {
  const { meta, criteria } = readTask(taskDir);
  const taskAllowlist = typeof allowlistForTask === 'function'
    ? allowlistForTask(taskDir, String(meta.id), criteria.criteria.map((criterion) => String(criterion.id)))
    : null;
  const record = readRecord(path.join(taskDir, 'acceptance.json'));
  const entry = acceptors.find((item) => item.keyId === record.keyId);
  const signatureOk = Boolean(entry) && verifyRecord(record, entry.publicKeyPem);
  const revoked = Boolean(entry && entry.revokedAt && record.acceptedAt
    && new Date(record.acceptedAt) > new Date(entry.revokedAt));
  const base = classifyAcceptance(record, { signatureOk, revoked });
  const result = {
    task: String(meta.id),
    dir: path.relative(repo, taskDir).split(path.sep).join('/'),
    status: base.status,
    provenance: base.status,
    reason: base.reason,
    version: record.version,
    risk: record.risk,
    redProven: Boolean(record.red) && record.version >= 6
      ? record.red.baseSha === record.contractCommit
      : Boolean(record.red) && record.red.contractCommit === record.contractCommit,
    executed: 0,
    failed: 0,
    failedIds: [],
    timedOutIds: [],
    results: [],
    allowed: [],
    baseline: null,
    expiredBaseline: false,
  };

  /* Легаси и недоверенные записи не исполняем: команды из них не доказаны ключом. */
  if (base.status === 'legacy' || base.status === 'untrusted' || base.status === 'error') return result;

  const env = { ...runTmp.env, TASK_ID: String(meta.id), TASK_DIR: taskDir, REPO_ROOT: repo, TASK_RUN: 'regress', NO_COLOR: '1' };
  const results = [];

  for (const cmd of criteria.setup) {
    const run = await runCommand(cmd, { cwd: repo, env, timeoutMs: 300000 });
    if (run.exitCode !== 0) {
      return { ...result, status: 'error', reason: 'setup: ' + cmd + ' (exit ' + run.exitCode + ')', executed: 0 };
    }
  }
  try {
    for (const criterion of criteria.criteria) {
      const id = String(criterion.id);
      if (isManual(criterion)) { results.push({ id, passed: null, manual: true, durationMs: 0, reasons: [] }); continue; }
      /*
       * 0198: критерий границ проверяет, что дерево не вышло за allowedPaths СВОЕГО
       * задания. В режиме приёмки в дереве лежат изменения кандидата, и такой
       * критерий старой задачи неизбежно краснеет. Границы кандидата проверяет его
       * verify; здесь scope-критерий пропускается и это видно в отчёте.
       */
      const isScope = (Array.isArray(criterion.tags) && criterion.tags.includes('scope'))
        || /\bscope\b/iu.test(String(criterion.command));
      if (changed.length > 0 && isScope) {
        results.push({ id, passed: null, skipped: true, scope: true, durationMs: 0, reasons: [] });
        continue;
      }
      const cwd = criterion.cwd ? path.resolve(repo, criterion.cwd) : repo;
      const run = await runCommand(criterion.command, { cwd, env, timeoutMs: Number(criterion.timeoutMs || timeoutMs) });
      const expectation = evaluateExpectation(criterion.expect, run);
      results.push({
        id,
        passed: expectation.passed,
        durationMs: run.durationMs,
        reasons: run.timedOut
          ? [...expectation.reasons, 'таймаут после ' + Number(criterion.timeoutMs || timeoutMs) + ' ms']
          : expectation.reasons,
        exitCode: run.exitCode,
        timedOut: run.timedOut,
      });
    }
  } finally {
    for (const cmd of criteria.teardown) {
      await runCommand(cmd, { cwd: repo, env, timeoutMs: 300000 });
    }
  }

  /*
   * Известный провал (allowlist) не становится регрессом, но остаётся в отчёте:
   * строка allowed несёт причину, владельца и срок. При --strict просроченная
   * запись не подавляет провал — долг обязан быть починен или переутверждён.
   */
  result.allowed.push(...applyAllowlistToResults(results, taskAllowlist, String(meta.id), { strict }));
  const executed = results.filter((item) => item.passed !== null);
  const failed = executed.filter((item) => item.passed === false && !item.allowedBy);
  result.executed = executed.length;
  result.skipped = results.filter((item) => item.skipped === true).length;
  result.failed = failed.length;
  result.failedIds = failed.map((item) => item.id);
  result.timedOutIds = failed.filter((item) => item.timedOut).map((item) => item.id);
  result.results = results;
  if (failed.length > 0) {
    /* Падение важнее статуса провенанса: это и есть регресс. Таймаут — тоже
     * провал, но в выводе он помечается отдельно: это сигнал о перегрузке
     * раннера, а не о сломанном коде. */
    result.status = 'regressed';
    result.reason = 'провалены: ' + result.failedIds.join(', ')
      + (result.timedOutIds.length > 0 ? ' (таймаут: ' + result.timedOutIds.join(', ') + ')' : '');
  }
  return result;
}

const tasks = taskDirs();
const report = {
  version: 2,
  kind: 'regress',
  createdAt: new Date().toISOString(),
  repo,
  head: headCommit(repo),
  strict,
  baseline: null,
  filter: changed.length > 0 ? { mode: 'changed', paths: changed } : null,
  budgetMs: budgetMs > 0 ? budgetMs : null,
  notRun: [],
  tasks: [],
};

if (tasks.length === 0) {
  if (argv.out) writeJson(path.resolve(repo, String(argv.out)), report);
  console.log('task-regress: принятых заданий нет (в ' + path.relative(repo, tasksRoot) + ')');
  process.exit(0);
}

const regressStartedAt = Date.now();
for (const taskDir of tasks) {
  /* 0198: бюджет шага — не начинать следующее задание после исчерпания; не прогнанное видно. */
  if (budgetMs > 0 && Date.now() - regressStartedAt >= budgetMs) {
    const taskId = path.basename(taskDir);
    report.notRun.push(taskId);
    report.tasks.push({
      task: taskId,
      dir: path.relative(repo, taskDir).split(path.sep).join('/'),
      status: 'not-run',
      provenance: 'not-run',
      reason: 'бюджет шага ' + budgetMs + ' ms исчерпан: критерии не запускались',
      executed: 0,
      failed: 0,
      failedIds: [],
      timedOutIds: [],
      results: [],
      allowed: [],
      baseline: null,
      expiredBaseline: false,
    });
    continue;
  }
  try {
    report.tasks.push(await regressTask(taskDir, allowlistForTask));
  } catch (err) {
    report.tasks.push({
      task: path.basename(taskDir),
      dir: path.relative(repo, taskDir).split(path.sep).join('/'),
      status: 'error',
      provenance: 'error',
      reason: err.message,
      results: [],
    });
  }
}

report.allowlist = {
  source: allowlistState.source,
  files: allowlistState.files,
  entries: allowlistState.global
    ? allowlistState.global.entries.length
    : allowlistState.files.reduce((sum, item) => sum + item.entries, 0),
  problems: allowlistState.problems,
};

/*
 * 0225: разбор долга — какие записи ещё что-то разрешают (used), какие уже мертвы
 * (stale: критерий прошёл), какие не проверялись (unexercised) и какие истекают.
 */
const allowlistEntriesAll = [];
if (allowlistState.global) allowlistEntriesAll.push(...allowlistState.global.entries);
for (const item of legacyAllowlists.values()) {
  if (item && Array.isArray(item.entries)) allowlistEntriesAll.push(...item.entries);
}
report.allowlist.entriesDetail = analyzeAllowlist(allowlistEntriesAll, report.tasks, {
  now: new Date(),
  expiringDays: Number(argv['expiring-days'] || 7),
});

/* Baseline: осознанный долг, зафиксированный в репозитории. */
const baselinePath = argv.baseline ? path.resolve(repo, String(argv.baseline)) : null;
const baseline = baselinePath && exists(baselinePath)
  ? loadBaseline(fs.readFileSync(baselinePath, 'utf8'))
  : null;
if (baseline) {
  report.baseline = { file: path.relative(repo, baselinePath).split(path.sep).join('/'), entries: baseline.entries.length, generatedAt: baseline.generatedAt };
  for (const item of report.tasks) {
    const entry = baselineEntry(baseline, item.task, item.provenance);
    if (!entry) continue;
    item.expiredBaseline = isExpired(entry);
    item.baseline = entry;
    /*
     * Только законный долг можно «погасить» baseline. Регресс остаётся регрессом:
     * baseline фиксирует, что красного не было, а не разрешение ломаться.
     */
    if (item.provenance === 'unproven-lawful' && item.status === 'unproven-lawful') {
      item.status = 'baselined';
    }
  }
}

const counts = {};
for (const item of report.tasks) counts[item.status] = (counts[item.status] || 0) + 1;
const timeouts = report.tasks.filter((item) => (item.timedOutIds || []).length > 0).length;
const allowedCount = report.tasks.reduce((sum, item) => sum + (item.allowed || []).length, 0);
const allowedExpired = report.tasks.reduce((sum, item) => sum + (item.allowed || []).filter((entry) => entry.expired).length, 0);
report.summary = {
  total: report.tasks.length,
  ...counts,
  ...(allowedCount > 0 ? { allowed: allowedCount } : {}),
  ...(report.notRun.length > 0 ? { notRun: report.notRun.length } : {}),
  ...(allowedExpired > 0 ? { allowlistExpired: allowedExpired } : {}),
  ...(report.allowlist.entriesDetail.stale > 0 ? { stale: report.allowlist.entriesDetail.stale } : {}),
  ...(report.allowlist.entriesDetail.expiring > 0 ? { expiring: report.allowlist.entriesDetail.expiring } : {}),
  ...(timeouts > 0 ? { timeout: timeouts } : {}),
};

const writeBaselinePath = argv['write-baseline'] ? path.resolve(repo, String(argv['write-baseline'])) : null;
if (writeBaselinePath) {
  const reviewBy = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const entries = baselineCandidates(report.tasks, { includeViolations: Boolean(argv['include-violations']) })
    .map((entry) => ({ ...entry, since: new Date().toISOString().slice(0, 10), reviewBy }));
  writeJson(writeBaselinePath, { version: 1, generatedAt: new Date().toISOString(), entries });
  console.log('task-regress: baseline записан в ' + path.relative(repo, writeBaselinePath) + ' (' + entries.length + ' записей)');
}

const out = String(argv.out || '');
if (out) writeJson(path.resolve(repo, out), report);

if (argv.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('task-regress: ' + report.summary.total + ' задач(и)' + (strict ? ' [strict]' : ''));
  if (report.allowlist && report.allowlist.entries > 0) {
    console.log('  allowlist: ' + report.allowlist.entries + ' записей (' + (report.allowlist.source || 'legacy') + ')');
  }
  for (const problem of report.allowlist && report.allowlist.problems ? report.allowlist.problems : []) {
    console.log('  WARN allowlist: ' + problem);
  }
  for (const item of report.tasks) {
    const mark = item.status.toUpperCase();
    const extra = item.baseline
      ? '  baseline' + (item.expiredBaseline ? ' ПРОСРОЧЕН (' + item.baseline.reviewBy + ')' : ' до ' + (item.baseline.reviewBy || '—'))
      : '';
    console.log('  ' + mark.padEnd(20) + ' ' + item.task + '  ' + (item.reason || '') + extra);
    for (const allowed of item.allowed || []) {
      const term = allowed.reviewBy
        ? (allowed.expired ? ' ПРОСРОЧЕН ' + allowed.reviewBy : ' до ' + allowed.reviewBy)
        : ' без срока';
      console.log('      ДОПУЩЕНО ' + allowed.id + term + '  ' + allowed.reason);
    }
    for (const result of item.results || []) {
      if (result.passed === false && !result.allowedBy) {
        console.log('      ' + result.id + (result.timedOut ? ' (таймаут)' : '') + '  '
          + formatMs(result.durationMs) + '  ' + (result.reasons || []).join('; '));
      }
    }
  }
  console.log('Итог: ' + Object.entries(report.summary).filter(([key]) => key !== 'total').map(([key, value]) => key + ' ' + value).join(', '));
}

/* Exit: регресс, ошибка, недоверенная запись и нарушение — всегда; долг — по правилам. */
const failing = report.tasks.filter((item) => item.status === 'not-run' || shouldFail(item, strict));
process.exit(failing.length > 0 ? 1 : 0);
