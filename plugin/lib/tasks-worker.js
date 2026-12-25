/*
 * 0275 (2.8.28): тяжёлый обход доски в отдельном потоке.
 *
 * Worker читает root только read-only (readRepository/boardFingerprint),
 * держит ограниченный кэш «root → {fingerprint, board}» и отвечает на
 * запросы главного потока. Кэш живёт здесь, а не в обработчике, поэтому
 * главный поток не занимается ни glob-сопоставлением, ни хешированием.
 */
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import { readRepository } from './state.js';
import { boardFingerprint } from './tasks-fingerprint.js';

/* Кэш ограничен: долгие сессии не должны копить доски всех корней. */
const CACHE_LIMIT = 8;
const cache = new Map();

function remember(root, fingerprint, board) {
  if (cache.has(root)) cache.delete(root);
  cache.set(root, { fingerprint, board });
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

function boardFor(root) {
  const fingerprint = boardFingerprint(root);
  const cached = cache.get(root);
  if (cached && cached.fingerprint === fingerprint) {
    /* LRU: только что прочитанный корень становится свежим. */
    cache.delete(root);
    cache.set(root, cached);
    return { board: cached.board, cached: true };
  }
  /*
   * Отпечаток снят до чтения доски. Если файл изменился между ними,
   * сохранённый отпечаток станет старым, следующий запрос это увидит и
   * перечитает доску. Устаревшую доску под свежим отпечатком не кладём.
   */
  const board = readRepository(root);
  remember(root, fingerprint, board);
  return { board, cached: false };
}

parentPort.on('message', (request) => {
  const id = request ? request.id : undefined;
  try {
    const raw = request && typeof request.root === 'string' ? request.root : '';
    if (!raw || !path.isAbsolute(raw)) {
      throw new Error('worker /api/tasks: root должен быть абсолютным путём');
    }
    const result = boardFor(path.resolve(raw));
    parentPort.postMessage({ id, ok: true, board: result.board, cached: result.cached });
  } catch (error) {
    parentPort.postMessage({
      id,
      ok: false,
      error: String(error && error.message ? error.message : error),
    });
  }
});
