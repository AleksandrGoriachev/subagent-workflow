/*
 * 0216 (письмо structure--19): исполнительская запись и критерий executor-launched.
 *
 * Проблема: TASK-META объявляет исполнителя словом, а движок не проверяет ни того,
 * что объявленный узел запускался, ни того, что исполняла не сессия постановщика.
 * За 118 заданий история репозитория говорит «executor: subagent:coordinator», но
 * доказательства запуска нет — утверждение недоказуемо.
 *
 * Здесь только данные и решение, без побочных эффектов: запись executorRun пишет
 * task-verify (тот, кто реально исполнял), приёмка читает её и решает по политике
 * проекта `executor.policy`: off | warn (по умолчанию) | fail.
 */
import fs from 'node:fs';
import path from 'node:path';

export const EXECUTOR_POLICIES = ['off', 'warn', 'fail'];
export const DEFAULT_EXECUTOR_POLICY = 'warn';

/** Файл исполнительской записи рядом с артефактами задания (не в acceptance.json). */
export function executorRunFile(taskDir) {
  return path.join(taskDir, 'executor-run.json');
}

/** Политика проекта: workflow.config.json -> executor.policy (по умолчанию warn). */
export function executorPolicy(config) {
  const block = config && typeof config === 'object' && config.executor && typeof config.executor === 'object'
    ? config.executor
    : {};
  const raw = typeof block.policy === 'string' ? block.policy.trim().toLowerCase() : '';
  return { policy: EXECUTOR_POLICIES.includes(raw) ? raw : DEFAULT_EXECUTOR_POLICY };
}

/** Запись из окружения исполнителя. Слово контракта сюда не попадает. */
export function executorRunFromEnv({ meta, env = process.env, now = new Date() } = {}) {
  const session = String(env.DSH_SESSION_ID || env.TASK_ACTOR_SESSION || '').trim();
  const node = String(env.WF_ACTOR_NODE || env.DSH_ACTOR_NODE || '').trim();
  const model = String(env.DSH_MODEL || '').trim();
  return {
    session: session || null,
    node: node || null,
    model: model || null,
    source: session ? 'env' : 'unknown',
    declared: meta && meta.executor ? String(meta.executor) : null,
    at: now.toISOString(),
  };
}

/**
 * Решение по записи. Провал — это недоказуемость запуска или исполнение
 * постановщиком, а не «исполнитель назван непривычно»: имя узла сверяется с
 * объявленным, только если узел вообще записан.
 */
export function evaluateExecutorRun(run, { meta, record, policy = DEFAULT_EXECUTOR_POLICY } = {}) {
  const level = EXECUTOR_POLICIES.includes(String(policy)) ? String(policy) : DEFAULT_EXECUTOR_POLICY;
  const problems = [];
  const notes = [];
  if (level === 'off') return { level, problems, notes };
  if (!run || typeof run !== 'object' || !run.session) {
    problems.push('executorRun отсутствует: задание не несёт доказательства запуска исполнителя (task-verify его не записал)');
  } else {
    const declared = meta && meta.executor ? String(meta.executor).replace(/^subagent:/u, '') : '';
    const node = run.node ? String(run.node).replace(/^subagent:/u, '') : '';
    if (declared !== '' && node !== '' && node !== declared) {
      problems.push('исполнитель ' + node + ' не совпадает с объявленным ' + declared);
    }
    const issuerSession = record && record.issuedBy && record.issuedBy.session ? String(record.issuedBy.session) : '';
    if (issuerSession !== '' && String(run.session) === issuerSession) {
      problems.push('исполняла сессия постановщика (' + issuerSession + '): координатор не исполняет код задания');
    }
    if (run.source !== 'env') notes.push('executorRun.source=' + String(run.source) + ': происхождение записи не подтверждено окружением');
    if (node === '') notes.push('executorRun без узла: сравнивать с объявленным нечего');
  }
  return { level, problems, notes };
}

/** Запись валидна, если это объект с сессией и временем. */
export function readExecutorRun(taskDir) {
  try {
    const file = executorRunFile(taskDir);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (!data.session || !data.at) return null;
    return data;
  } catch {
    return null;
  }
}
