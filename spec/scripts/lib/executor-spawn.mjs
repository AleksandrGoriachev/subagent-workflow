/*
 * 0221 (письмо structure--22, ответ workflow--25): исполнитель доказывается
 * ЗАПИСЬЮ СПАВНА, а не сессией того, кто запустил verify.
 *
 * Дефект 2.8.7: executor-run.json писал task-verify, то есть окружение
 * координатора; при executor.policy=fail каждое честное задание отвергалось бы
 * как «исполнено постановщиком» (живой пример — 0448 у structure).
 *
 * Здесь только данные и решение, без побочных эффектов: запись пишет
 * task-spawn из ответа project_graph_spawn (childId = id сессии исполнителя),
 * приёмка читает её и решает по политике проекта executor.policy.
 *
 * Недоступный журнал прогонов — note, а не отказ (D2 контракта 0221): политика,
 * которая молча запрещает, хуже выключенной.
 */
import fs from 'node:fs';
import path from 'node:path';

export const EXECUTOR_POLICIES = ['off', 'warn', 'fail'];
export const DEFAULT_EXECUTOR_POLICY = 'warn';

/** Файл записи спавна рядом с артефактами задания. */
export function executorSpawnFile(taskDir) {
  return path.join(taskDir, 'executor-spawn.json');
}

/** Узел в одной форме: «subagent:worker» и «worker» — один узел. */
export function normalizeNode(value) {
  return String(value === undefined || value === null ? '' : value).trim().replace(/^subagent:/u, '');
}

/** Политика проекта: workflow.config.json -> executor.policy (по умолчанию warn). */
export function executorPolicy(config) {
  const block = config && typeof config === 'object' && config.executor && typeof config.executor === 'object'
    ? config.executor
    : {};
  const raw = typeof block.policy === 'string' ? block.policy.trim().toLowerCase() : '';
  return { policy: EXECUTOR_POLICIES.includes(raw) ? raw : DEFAULT_EXECUTOR_POLICY };
}

/** Журнал прогонов из конфига проекта (путь относительно корня) или пустая строка. */
export function spawnJournalPathOf(config) {
  const block = config && typeof config === 'object' && config.executor && typeof config.executor === 'object'
    ? config.executor
    : {};
  return typeof block.spawnJournal === 'string' ? block.spawnJournal.trim() : '';
}

/** Запись спавна: объект с childId и временем; иначе null (битую не считаем доказательством). */
export function readExecutorSpawn(taskDir) {
  try {
    const file = executorSpawnFile(taskDir);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (typeof data.childId !== 'string' || data.childId.trim() === '') return null;
    return data;
  } catch {
    return null;
  }
}

function journalEntriesOf(text) {
  const data = JSON.parse(text);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.entries)) return data.entries;
  if (data && Array.isArray(data.runs)) return data.runs;
  return [];
}

/**
 * Сверка childId с журналом прогонов. Журнал — данные хоста: файл (массив или
 * {entries:[...]}) либо каталог таких файлов. Сбой чтения — checked:false,
 * а не отказ.
 */
export function checkSpawnJournal({ journalPath, childId, node, root } = {}) {
  const id = String(childId || '').trim();
  if (!journalPath) return { checked: false, ok: null, reason: 'журнал прогонов не указан (--journal или executor.spawnJournal)' };
  let entries = [];
  try {
    const stat = fs.statSync(journalPath);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(journalPath)) {
        if (!name.endsWith('.json')) continue;
        try { entries = entries.concat(journalEntriesOf(fs.readFileSync(path.join(journalPath, name), 'utf8'))); }
        catch { /* один битый файл не отменяет остальные */ }
      }
    } else {
      entries = journalEntriesOf(fs.readFileSync(journalPath, 'utf8'));
    }
  } catch (error) {
    return { checked: false, ok: null, reason: 'журнал недоступен: ' + (error && error.code ? error.code : String(error)) };
  }
  const wanted = id.toLowerCase();
  const found = entries.filter((entry) => entry && typeof entry === 'object' && String(entry.childId || '').trim().toLowerCase() === wanted);
  if (found.length === 0) {
    return { checked: true, ok: false, reason: 'childId ' + id + ' не найден в журнале прогонов (' + journalPath + ')' };
  }
  const byNode = found.filter((entry) => normalizeNode(entry.node) === normalizeNode(node));
  if (byNode.length === 0) {
    return { checked: true, ok: false, reason: 'childId ' + id + ' в журнале принадлежит узлу «' + normalizeNode(found[0].node) + '», а не «' + normalizeNode(node) + '»' };
  }
  const roots = byNode.map((entry) => String(entry.root || '')).filter((value) => value !== '');
  if (root && roots.length > 0) {
    const want = path.resolve(root).toLowerCase();
    const hit = roots.some((value) => path.resolve(value).toLowerCase() === want);
    if (!hit) {
      return { checked: true, ok: false, reason: 'childId ' + id + ' записан для другого корня (' + roots[0] + ')' };
    }
  }
  return { checked: true, ok: true, reason: '' };
}

/**
 * Решение приёмки. Провал — отсутствие записи, расхождение узла или исполнение
 * постановщиком; неподтверждённый/недоступный журнал — note (D2).
 */
export function evaluateExecutorSpawn(spawn, { meta, record, verifySession, policy = DEFAULT_EXECUTOR_POLICY } = {}) {
  const level = EXECUTOR_POLICIES.includes(String(policy)) ? String(policy) : DEFAULT_EXECUTOR_POLICY;
  const problems = [];
  const notes = [];
  if (level === 'off') return { level, problems, notes };
  const declared = normalizeNode(meta && meta.executor);
  const id = spawn && typeof spawn === 'object' && typeof spawn.childId === 'string' ? spawn.childId.trim() : '';
  if (id === '') {
    problems.push('executor-spawn.json отсутствует: запуск исполнителя не объявлен'
      + ' (node <движок>/scripts/task-spawn.mjs --task <задание> --child <childId из project_graph_spawn>)');
    return { level, problems, notes };
  }
  const node = normalizeNode(spawn.node);
  if (node === '') notes.push('executorSpawn без узла: сравнивать с объявленным нечего');
  else if (declared !== '' && node !== declared) {
    problems.push('исполнитель ' + node + ' не совпадает с объявленным ' + declared);
  }
  const verify = String(verifySession || '').trim();
  const issuer = record && record.issuedBy && record.issuedBy.session ? String(record.issuedBy.session).trim() : '';
  if (verify !== '' && id === verify) {
    problems.push('исполняла сессия постановщика (' + verify + '): запуск не доказан — childId спавна совпал с сессией verify');
  } else if (issuer !== '' && id === issuer) {
    problems.push('исполняла сессия постановщика (' + issuer + '): childId спавна совпал с issuedBy.session');
  }
  const journal = spawn.journal && typeof spawn.journal === 'object' ? spawn.journal : null;
  if (journal && journal.checked === true && journal.ok === false) {
    problems.push('childId ' + id + ' не подтверждён журналом прогонов: ' + String(journal.reason || 'без причины'));
  } else if (!journal || journal.checked !== true) {
    notes.push('журнал прогонов не проверен: ' + String(journal && journal.reason ? journal.reason : 'журнал не указан'));
  }
  if (String(spawn.source || '') !== 'host-response') {
    notes.push('executorSpawn.source=' + String(spawn.source || '') + ': происхождение записи не названо ответом хоста');
  }
  return { level, problems, notes };
}
