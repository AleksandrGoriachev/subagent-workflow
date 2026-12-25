/*
 * 0275 (2.8.28): неблокирующая доска для /workflow/api/tasks.
 *
 * Тяжёлый обход уходит в worker. Совсем маленькие корни (не больше
 * LIGHT_TASK_LIMIT задач и LIGHT_FILE_LIMIT файлов) читаются здесь же с
 * отдельным ограниченным кэшем: так первый ответ панели не ждёт запуска
 * потока в тесном окне рендера, а событийный цикл блокируется на единицы
 * миллисекунд. Worker держит кэш по корням; неактивный worker снимается с
 * учёта (unref) и через TTL завершается, поэтому ни поток, ни таймер не
 * мешают процессу и тестам завершиться. Ошибка worker-а отклоняет запрос,
 * а не отдаёт старую доску.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { loadConfig, listRepoFiles, readRepository, fromPosix } from './state.js';
import { boardFingerprint } from './tasks-fingerprint.js';

const WORKER_URL = new URL('./tasks-worker.js', import.meta.url);
const IDLE_MS = 60000;
const LIGHT_TASK_LIMIT = 20;
const LIGHT_FILE_LIMIT = 500;
const LIGHT_CACHE_LIMIT = 8;

let worker = null;
let pending = new Map();
let nextId = 1;
let idleTimer = null;
const lightCache = new Map();

function clearIdleTimer() {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdle() {
  clearIdleTimer();
  if (!worker || pending.size > 0) return;
  worker.unref();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pending.size === 0) stopWorker('worker /api/tasks остановлен по простою');
  }, IDLE_MS);
  idleTimer.unref();
}

function stopWorker(reason) {
  const current = worker;
  worker = null;
  clearIdleTimer();
  const waiting = pending;
  pending = new Map();
  if (current) {
    current.removeAllListeners();
    try {
      const terminated = current.terminate();
      if (terminated && typeof terminated.catch === 'function') terminated.catch(() => {});
    } catch {
      /* поток уже завершился */
    }
  }
  if (waiting.size > 0) {
    const error = new Error(reason);
    for (const item of waiting.values()) item.reject(error);
  }
}

function ensureWorker() {
  if (worker) return worker;
  /*
   * Не наследуем execArgv: `--input-type=module` (запуск скрипта через stdin)
   * несовместим с file-URL worker-а, а лишние флаги харнесса потоку не нужны.
   */
  const created = new Worker(WORKER_URL, { execArgv: [] });
  created.unref();
  created.on('message', (message) => {
    if (worker !== created) return;
    if (!message || message.id === undefined) return;
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    if (message.ok) item.resolve(message.board);
    else item.reject(new Error(String(message.error || 'worker /api/tasks: неизвестная ошибка')));
    if (pending.size === 0) scheduleIdle();
  });
  created.on('error', (error) => {
    if (worker !== created) return;
    stopWorker('worker /api/tasks упал: ' + (error && error.message ? error.message : String(error)));
  });
  created.on('exit', (code) => {
    if (worker !== created) return;
    stopWorker('worker /api/tasks завершился (exit=' + code + ') до ответа');
  });
  worker = created;
  return created;
}

function taskDirectoryCount(root) {
  const config = loadConfig(root);
  const tasksDir = path.resolve(root, fromPosix(config.tasksDir || 'docs/tasks'));
  let entries;
  try {
    entries = fs.readdirSync(tasksDir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let count = 0;
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    count += 1;
    if (count > LIGHT_TASK_LIMIT) return count;
  }
  return count;
}

function lightInputs(root) {
  if (taskDirectoryCount(root) > LIGHT_TASK_LIMIT) return null;
  let repoFiles;
  try {
    repoFiles = listRepoFiles(root);
  } catch {
    return null;
  }
  if (repoFiles.length > LIGHT_FILE_LIMIT) return null;
  return { repoFiles };
}

function rememberLight(root, fingerprint, board) {
  if (lightCache.has(root)) lightCache.delete(root);
  lightCache.set(root, { fingerprint, board });
  while (lightCache.size > LIGHT_CACHE_LIMIT) {
    const oldest = lightCache.keys().next().value;
    lightCache.delete(oldest);
  }
}

function readLightBoard(root, inputs) {
  const fingerprint = boardFingerprint(root, { repoFiles: inputs.repoFiles });
  const cached = lightCache.get(root);
  if (cached && cached.fingerprint === fingerprint) {
    lightCache.delete(root);
    lightCache.set(root, cached);
    return cached.board;
  }
  const board = readRepository(root, { repoFiles: inputs.repoFiles });
  rememberLight(root, fingerprint, board);
  return board;
}

/** Прочитать доску root вне главного потока. Возвращает промис ответа API. */
export function readBoardAsync(root) {
  const raw = root === undefined || root === null ? '' : String(root);
  if (!raw || !path.isAbsolute(raw)) {
    return Promise.reject(new Error('root должен быть абсолютным путём'));
  }
  const resolved = path.resolve(raw);
  let inputs = null;
  try {
    inputs = lightInputs(resolved);
  } catch {
    inputs = null;
  }
  if (inputs !== null) {
    try {
      return Promise.resolve(readLightBoard(resolved, inputs));
    } catch (error) {
      return Promise.reject(error);
    }
  }
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = ensureWorker();
    } catch (error) {
      reject(error);
      return;
    }
    const id = nextId;
    nextId += 1;
    const wasIdle = pending.size === 0;
    pending.set(id, { resolve, reject });
    if (wasIdle) target.ref();
    clearIdleTimer();
    try {
      target.postMessage({ id, root: resolved });
    } catch (error) {
      pending.delete(id);
      if (pending.size === 0) scheduleIdle();
      reject(error);
    }
  });
}
