/**
 * 0731 — утечка /tmp из прогонов критериев. task-verify / task-red / task-regress
 * запускают критерии напрямую (`node test/...`), мимо tools/test.mjs, поэтому
 * каждый прогон критерия создавал свои mkdtemp-каталоги и оставлял их в /tmp.
 *
 * Решение одно на все три раннера: один каталог прогона mkdtemp в os.tmpdir()
 * на запуск скрипта, process.env.TMPDIR/TEMP/TMP (и env детей) — на него,
 * удаление в finally/exit и на SIGINT/SIGTERM. Дети наследуют TMPDIR через
 * process.env (runCommand/spawnSyncPipeFree берут его по умолчанию), поэтому
 * ни одна команда критерия не пишет в настоящий /tmp.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Создать каталог прогона и повесить TMPDIR/TEMP/TMP на него.
 * @param {string} [prefix] — префикс имени в os.tmpdir().
 * @returns {{dir: string, env: {TMPDIR: string, TEMP: string, TMP: string}, cleanup: () => void}}
 */
export function createRunTmp(prefix = 'wf-task-run-') {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  const env = { TMPDIR: dir, TEMP: dir, TMP: dir };
  process.env.TMPDIR = dir;
  process.env.TEMP = dir;
  process.env.TMP = dir;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* не осилили — не валим критерий */ }
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });
  return { dir, env, cleanup };
}
