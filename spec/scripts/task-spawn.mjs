#!/usr/bin/env node
/*
 * 0221: запись спавна исполнителя из ОТВЕТА ХОСТА.
 *
 * Постановщик вызывает project_graph_spawn, получает childId и сразу пишет им
 * docs/tasks/<id>/executor-spawn.json. Слово контракта сюда не попадает: запись
 * строится из ответа хоста, а не из TASK-META.
 *
 *   node scripts/task-spawn.mjs --task docs/tasks/0221 --child <childId>
 *        [--node <узел>] [--provider <p>] [--model <m>] [--journal <файл|каталог>] [--json]
 *
 * --node по умолчанию берётся из meta.executor. --journal по умолчанию —
 * workflow.config.json -> executor.spawnJournal, иначе WF_SPAWN_JOURNAL.
 * childId не подтверждается журналом — отказ (exit 1); журнал недоступен —
 * запись создаётся с note (exit 0), как договорено в D2 контракта 0221.
 */
import path from 'node:path';
import {
  parseArgv, readTask, writeJson, loadConfig, repoRoot, fail, toPosix,
} from './lib/common.mjs';
import {
  executorSpawnFile, normalizeNode, spawnJournalPathOf, checkSpawnJournal,
} from './lib/executor-spawn.mjs';

const argv = parseArgv(process.argv.slice(2));
if (argv.help || !argv.task) {
  console.log('Usage: node task-spawn.mjs --task <dir> --child <childId> [--node <узел>] [--provider <p>] [--model <m>] [--journal <файл|каталог>] [--json]');
  console.log('Пишет executor-spawn.json из ответа project_graph_spawn (childId = id сессии исполнителя).');
  console.log('Журнал прогонов (executor.spawnJournal или --journal) сверяет childId; недоступный журнал — note, а не отказ.');
  process.exit(argv.task ? 0 : 1);
}

try {
  const taskDir = path.resolve(argv.task);
  const repo = path.resolve(argv.repo || repoRoot(taskDir));
  const { meta } = readTask(taskDir);
  const childId = String(argv.child || '').trim();
  if (childId === '') fail('task-spawn: --child обязателен: childId из ответа project_graph_spawn (пустой id ничего не доказывает)');
  const node = normalizeNode(argv.node || meta.executor);
  if (node === '') fail('task-spawn: нет узла: передайте --node <узел> или объявите executor в TASK-META');
  const config = loadConfig(repo);
  const journalArg = argv.journal || spawnJournalPathOf(config) || process.env.WF_SPAWN_JOURNAL || '';
  const journal = journalArg === ''
    ? { checked: false, ok: null, reason: 'журнал прогонов не указан (--journal или executor.spawnJournal)' }
    : checkSpawnJournal({ journalPath: path.resolve(repo, journalArg), childId, node, root: repo });
  if (journal.checked === true && journal.ok === false) {
    console.error('task-spawn: childId ' + childId + ' не подтверждён журналом прогонов: ' + journal.reason);
    console.error('  запись не создана: сначала запустите узел через project_graph_spawn и передайте его childId');
    process.exit(1);
  }
  const at = new Date().toISOString();
  const record = {
    childId,
    node,
    provider: argv.provider ? String(argv.provider) : null,
    model: argv.model ? String(argv.model) : null,
    declared: meta && meta.executor ? String(meta.executor) : null,
    source: 'host-response',
    at,
    journal,
  };
  const file = executorSpawnFile(taskDir);
  writeJson(file, record);
  if (argv.json) {
    console.log(JSON.stringify({ ok: true, file: toPosix(file), record }, null, 2));
  } else {
    console.log('task-spawn: запись ' + toPosix(path.relative(repo, file)) + ' (childId=' + childId + ', node=' + node + ')');
    if (journal.checked === true) console.log('  журнал: childId подтверждён');
    else console.log('  журнал: не проверен — ' + journal.reason);
  }
} catch (error) {
  if (error && error.code === 'TASK_FAIL') throw error;
  console.error('task-spawn: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
