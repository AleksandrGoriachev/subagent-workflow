/*
 * 0198 (T1): пред-приёмочный регресс — политика проекта и запуск task-regress
 * на путях кандидата.
 *
 * Механика принадлежит движку: отбор принятых заданий по covers, перезапуск их
 * критериев, allowlist/baseline — всё это уже есть в task-regress. Здесь только
 * решение проекта (off|warn|fail, бюджет) и мост между verify и приёмкой.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSyncPipeFree, quoteArg, exists, readJson, toPosix } from '../common.mjs';

const REGRESS_SCRIPT = path.resolve(import.meta.dirname, '..', '..', 'task-regress.mjs');
const POLICY_VALUES = new Set(['off', 'warn', 'fail']);
const DEFAULT_BUDGET_MS = 600000;
const BAD_STATUSES = new Set(['regressed', 'error', 'untrusted', 'unproven-violation', 'not-run']);

/** Политика проекта: workflow.config.json -> regress.preAccept / preAcceptBudgetMs. */
export function preAcceptPolicy(config) {
  const block = config && typeof config === 'object' && config.regress && typeof config.regress === 'object'
    ? config.regress
    : {};
  const raw = typeof block.preAccept === 'string' ? block.preAccept.trim().toLowerCase() : 'off';
  const policy = POLICY_VALUES.has(raw) ? raw : 'off';
  const budgetRaw = Number(block.preAcceptBudgetMs);
  const budgetMs = Number.isFinite(budgetRaw) && budgetRaw > 0 ? Math.floor(budgetRaw) : DEFAULT_BUDGET_MS;
  return { policy, budgetMs };
}

/**
 * Пути кандидата без артефактов текущего задания: docs/tasks/<id>/** не должны
 * пересекаться с covers старых задач — иначе каждое задание «задевало» бы своё
 * же дерево и гейт срабатывал бы всегда.
 */
export function gateChangedPaths(changedPaths, taskId) {
  const prefix = 'docs/tasks/' + String(taskId) + '/';
  const out = new Set();
  for (const raw of Array.isArray(changedPaths) ? changedPaths : []) {
    const file = toPosix(String(raw)).replace(/^\.\//u, '').trim();
    if (file === '' || file.startsWith(prefix)) continue;
    out.add(file);
  }
  return [...out].sort();
}

function failedIdsOf(item) {
  return Array.isArray(item && item.failedIds) ? item.failedIds.map(String) : [];
}

/** Сводка по отчёту task-regress: что провалено, что допущено, что не прогнано. */
export function summarizeRegressReport(report, { policy, changed, budgetMs }) {
  const tasks = Array.isArray(report && report.tasks) ? report.tasks : [];
  const failing = [];
  for (const item of tasks) {
    const status = String(item && item.status);
    if (status === 'allowed' || status === 'baselined' || status === 'ok') continue;
    const ids = failedIdsOf(item);
    if (ids.length > 0 || BAD_STATUSES.has(status)) {
      failing.push({
        task: String(item.task || ''),
        status,
        ids,
        reason: typeof item.reason === 'string' ? item.reason : '',
      });
    }
  }
  /* 0198: просроченный reviewBy — долг, который больше не подавляет провал. */
  let allowlistExpired = 0;
  for (const item of tasks) {
    const expired = Array.isArray(item.allowed) ? item.allowed.filter((entry) => entry && entry.expired === true) : [];
    for (const entry of expired) {
      allowlistExpired += 1;
      failing.push({
        task: String(item.task || ''),
        status: 'allowlist-expired',
        ids: [String(entry.id || '')].filter(Boolean),
        reason: 'просрочен reviewBy ' + String(entry.reviewBy || ''),
      });
    }
  }
  const allowDetail = report && report.allowlist && report.allowlist.entriesDetail
    ? report.allowlist.entriesDetail
    : null;
  const allowed = tasks.reduce((sum, item) => {
    const ids = Array.isArray(item.allowedIds) ? item.allowedIds.length : 0;
    const list = Array.isArray(item.allowed) ? item.allowed.length : 0;
    return sum + Math.max(ids, list);
  }, 0);
  const executed = tasks.reduce((sum, item) => sum + Number(item.executed || 0), 0);
  const notRunTasks = failing.filter((item) => item.status === 'not-run').map((item) => item.task);
  const failedCriteria = failing.reduce((sum, item) => sum + (item.status === 'not-run' ? 0 : item.ids.length), 0);
  const failedTasks = failing.filter((item) => item.status !== 'not-run' && (item.ids.length > 0 || BAD_STATUSES.has(item.status)));
  return {
    summary: {
      policy,
      mode: 'changed',
      changed: changed.length,
      tasks: tasks.length,
      executed,
      failed: failedCriteria,
      failedTasks: failedTasks.length,
      allowed,
      notRun: notRunTasks.length,
      allowlistExpired,
      ...(allowDetail && allowDetail.stale > 0 ? { stale: allowDetail.stale } : {}),
      ...(allowDetail && allowDetail.expiring > 0 ? { expiring: allowDetail.expiring } : {}),
      budgetMs,
      warned: policy === 'warn' && (failedTasks.length > 0 || notRunTasks.length > 0),
    },
    problems: failedTasks,
    notRun: notRunTasks,
    allowed,
  };
}

/**
 * Запуск task-regress на путях кандидата. Ошибка запуска не прячется: при fail
 * она останавливает приёмку, при warn — предупреждение с причиной.
 */
export function runPreAcceptRegress({ repo, taskId, changedPaths, policy = 'fail', budgetMs = DEFAULT_BUDGET_MS, timeoutMs, script }) {
  const changed = gateChangedPaths(changedPaths, taskId);
  const stamp = process.pid + '-' + Date.now();
  const outFile = path.join(os.tmpdir(), 'task-accept-regress-' + stamp + '.json');
  const changedFile = path.join(os.tmpdir(), 'task-accept-regress-' + stamp + '.txt');
  fs.writeFileSync(changedFile, changed.join(String.fromCharCode(10)) + String.fromCharCode(10), 'utf8');
  const args = [
    script || REGRESS_SCRIPT,
    '--repo', repo,
    '--out', outFile,
    '--changed-file', changedFile,
    '--budget-ms', String(budgetMs),
  ];
  const limit = Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : (Number(process.env.TASK_REGRESS_TIMEOUT_MS) > 0 ? Number(process.env.TASK_REGRESS_TIMEOUT_MS) : budgetMs + 120000);
  let run;
  try {
    run = spawnSyncPipeFree(process.execPath, args, {
      cwd: repo,
      encoding: 'utf8',
      timeout: limit,
      env: { ...process.env, TASK_RUN: 'accept-regress' },
      unsetEnv: ['TASK_ACCEPT_KEY', 'TASK_SIGN_KEY'],
    });
  } finally {
    try { fs.rmSync(changedFile, { force: true }); } catch { /* ignore */ }
  }
  let report = null;
  if (exists(outFile)) {
    try { report = readJson(outFile); } catch { report = null; }
  }
  try { fs.rmSync(outFile, { force: true }); } catch { /* ignore */ }
  const output = String((run && run.stdout) || '') + String((run && run.stderr) || '');
  if (!report) {
    const detail = (run && run.timedOut ? 'таймаут ' + limit + ' ms' : 'exit=' + (run && run.status))
      + ': ' + output.trim().split('\n').slice(-6).join(' / ');
    return { policy, changed, error: 'task-regress не дал отчёт (' + detail + ')', summary: null, problems: [], notRun: [], allowed: 0, output };
  }
  const result = summarizeRegressReport(report, { policy, changed, budgetMs });
  return { policy, changed, error: run && run.timedOut ? 'task-regress превысил ' + limit + ' ms' : null, ...result, exitCode: run && run.status, output };
}

/** Текст отказа для приёмки: называет задачи и критерии, а не только «не прошло». */
export function formatRegressFailure(gate) {
  const lines = [];
  if (gate && gate.error) lines.push(gate.error);
  /*
   * 0209 (письмо structure--16): перечень ниже — только ПРОВАЛИВШИЕСЯ задания,
   * а не весь отбор. Без этой строки «нет задачи X в списке» читается как
   * «X не отобрана» (structure искал, почему нет 0433, хотя она прошла).
   */
  const s = gate && gate.summary ? gate.summary : null;
  if (s && s.stale > 0) {
    lines.push('  долг allowlist: мёртвых записей ' + s.stale + ' (критерий уже проходит — запись требует удаления)');
  }
  if (s && s.expiring > 0) {
    lines.push('  долг allowlist: истекают ' + s.expiring + ' (reviewBy в пределах 7 дней)');
  }
  if (s) {
    lines.push('  отобрано заданий: ' + s.tasks + ', провалились: ' + s.failedTasks
      + (s.notRun > 0 ? ', не прогнаны: ' + s.notRun : '')
      + '; прогонов критериев: ' + s.executed + ' (бюджет ' + s.budgetMs + ' ms)');
  }
  for (const item of (gate && gate.problems) || []) {
    const ids = item.ids.length > 0 ? item.ids.join(', ') : (item.reason || item.status);
    lines.push('  ' + item.task + ': ' + ids);
  }
  if (gate && gate.notRun && gate.notRun.length > 0) {
    lines.push('  не прогнаны (бюджет ' + gate.summary.budgetMs + ' ms): ' + gate.notRun.join(', '));
  }
  return lines.join(String.fromCharCode(10));
}
