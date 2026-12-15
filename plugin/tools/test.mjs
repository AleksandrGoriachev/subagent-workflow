#!/usr/bin/env node
/*
 * Запуск тестов плагина одной командой: `node --test <каталог>` не работает
 * (Node принимает каталог за модуль), а оболочки по-разному раскрывают *.test.mjs.
 * Поэтому список собирает сам Node-скрипт — одинаково на Windows, Ubuntu и в CI.
 *
 * 0098 (2.6.93): гейт не должен давать ложный красный под нагрузкой.
 *  - прогон параллельный по умолчанию, но с умеренной параллельностью (до 3):
 *    полный параллел на загруженной машине изредка морит файл голодом, а
 *    последовательный вдвое медленнее. WF_TEST_CONCURRENCY задаёт явно;
 *  - полный вывод пишется в файл, при падении печатается путь и последние
 *    30 строк — по логу видно тест и причину, а не «exit 1».
 * Ретрай-обход не добавлен: гейт не маскирует падения.
 *
 * 0731 (2.8.20): утечка /tmp. На старте создаётся ОДИН каталог прогона
 * mkdtemp в os.tmpdir(); дочерним процессам выставляются TMPDIR/TEMP/TMP на
 * него, поэтому все mkdtempSync/os.tmpdir() внутри наборов исчезают вместе с
 * прогоном. Удаление — в finally, на SIGINT/SIGTERM и на exit; перед удалением
 * дерево процессов снимается (SIGTERM группе, потом SIGKILL), иначе дети успели
 * бы создать каталоги уже после rm.
 */
import { readdirSync, readFileSync, mkdirSync, mkdtempSync, rmSync, openSync, closeSync } from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testDir = path.join(root, 'test');
const files = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.join(testDir, name));

if (files.length === 0) {
  console.error('plugin test: в ' + testDir + ' нет *.test.mjs');
  process.exit(1);
}
console.log('plugin test: ' + files.length + ' файл(ов)');

/*
 * 0106 (2.6.96): по умолчанию снова параллельно. Причина прежних флейков —
 * ETIMEDOUT локального git в фикстурах — устранена в 2.6.93 (повтор команд и
 * WF_GIT_TIMEOUT_MS), поэтому последовательный режим нужен только для отладки:
 * WF_TEST_CONCURRENCY=1.
 */
const requestedConcurrency = Number(process.env.WF_TEST_CONCURRENCY);
const concurrency = Number.isFinite(requestedConcurrency) && requestedConcurrency > 0
  ? requestedConcurrency
  : Math.max(2, Math.min(3, os.cpus().length - 1));
const logsDir = path.join(root, '.tmp');
mkdirSync(logsDir, { recursive: true });
const logFile = path.join(logsDir, 'plugin-test-' + Date.now() + '.log');

/* 0731: один каталог прогона — и всё, что тесты делают во временном, живёт в нём. */
const runTmp = mkdtempSync(path.join(os.tmpdir(), 'wf-plugin-test-'));
const env = { ...process.env, TMPDIR: runTmp, TEMP: runTmp, TMP: runTmp };
/*
 * 0.9.0 (0034): карта внешнего движка не должна влиять на прогон. Наследованный
 * WF_ENGINE_ROOTS уводим в несуществующий файл: тесты карты задают свой путь
 * сами и возвращают прежнее значение.
 */
env.WF_ENGINE_ROOTS = path.join(runTmp, 'wf-plugin-test-engine-roots-' + process.pid + '-' + Date.now() + '.json');

const detached = process.platform !== 'win32';
const logFd = openSync(logFile, 'w');
let child = null;
let cleaned = false;

function killTree(signal) {
  if (!child || !child.pid) return;
  try {
    if (detached) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch { /* ребёнка уже нет */ }
}

function cleanup() {
  if (cleaned) return;
  cleaned = true;
  killTree('SIGTERM');
  try { if (child && child.exitCode === null) child.kill('SIGKILL'); } catch { /* уже нет */ }
  try { closeSync(logFd); } catch { /* закрыт */ }
  try { rmSync(runTmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* не осилили — не валим прогон */ }
}

process.on('SIGINT', () => { killTree('SIGTERM'); cleanup(); process.exit(130); });
process.on('SIGTERM', () => { killTree('SIGTERM'); cleanup(); process.exit(143); });
process.on('exit', cleanup);

child = spawn(process.execPath, ['--test', '--test-concurrency=' + concurrency, ...files], {
  cwd: root,
  stdio: ['ignore', logFd, logFd],
  env,
  detached,
});
child.on('error', (error) => {
  console.error('plugin test: не удалось запустить: ' + (error && error.message ? error.message : error));
  cleanup();
  process.exit(1);
});
child.on('close', (code) => {
  const status = code === null ? 1 : code;
  cleanup();
  if (status !== 0) {
    console.error('plugin test: лог: ' + logFile);
    try {
      const tail = readFileSync(logFile, 'utf8').split('\n').slice(-30).join('\n');
      console.error(tail);
    } catch (error) {
      console.error('plugin test: лог не прочитан: ' + (error && error.message ? error.message : error));
    }
  }
  process.exit(status);
});
