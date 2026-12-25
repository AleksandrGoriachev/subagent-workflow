/*
 * 0275 (2.8.28): отпечаток всех входов доски для инвалидации кэша.
 *
 * В отпечаток входят содержимое читаемых артефактов каждой задачи (включая
 * task.md — правка title ловится даже при том же размере файла), состав
 * каталога задач, список и stat-подпись файлов репозитория (от них зависят
 * protected-хеши), конфиг, HEAD, VERSION/SPEC и regress.baseline. Чтение
 * только read-only; ни один байт в корне не меняется.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  loadConfig,
  listRepoFiles,
  readGitHead,
  readWorkflowInfo,
  toPosix,
  fromPosix,
} from './state.js';

const BOARD_TASK_FILES = [
  'task.md',
  'criteria.json',
  'criteria.lock',
  'attack.json',
  'red.json',
  'verify.json',
  'acceptance.json',
];

function updateDigestFile(digest, label, file) {
  digest.update(label);
  digest.update('\0');
  try {
    const bytes = fs.readFileSync(file);
    digest.update('bytes:' + bytes.length + ':');
    digest.update(bytes);
  } catch (error) {
    digest.update('missing:' + (error && error.code ? error.code : 'error'));
  }
  digest.update('\0');
}

function fileStamp(file) {
  try {
    const stat = fs.statSync(file, { bigint: true });
    return 'ok:' + stat.size + ':' + stat.mtimeNs + ':' + stat.ctimeNs + ':' + stat.ino;
  } catch (error) {
    return 'missing:' + (error && error.code ? error.code : 'error');
  }
}

/** @returns {string} sha256 отпечатка входов доски. */
export function boardFingerprint(root, options = {}) {
  const resolved = path.resolve(root);
  const digest = crypto.createHash('sha256');
  const config = loadConfig(resolved);
  digest.update('root\0' + toPosix(resolved) + '\0');
  digest.update('configPath\0' + toPosix(config.file) + '\0');
  updateDigestFile(digest, 'config', config.file);

  const tasksDirRel = toPosix(config.tasksDir || 'docs/tasks');
  digest.update('tasksDir\0' + tasksDirRel + '\0');
  let entries = null;
  try {
    entries = fs.readdirSync(path.resolve(resolved, fromPosix(tasksDirRel)), { withFileTypes: true });
  } catch (error) {
    digest.update('tasksDirError\0' + (error && error.code ? error.code : 'error') + '\0');
  }
  if (entries !== null) {
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      digest.update('entry\0' + entry.name + '\0' + (entry.isDirectory() ? 'd' : 'f') + '\0');
      if (!entry.isDirectory()) continue;
      const dir = path.resolve(resolved, fromPosix(tasksDirRel), entry.name);
      for (const name of BOARD_TASK_FILES) {
        updateDigestFile(digest, 'artifact\0' + entry.name + '/' + name, path.join(dir, name));
      }
    }
  }

  const repoFiles = Array.isArray(options.repoFiles) ? options.repoFiles : listRepoFiles(resolved);
  digest.update('repoFiles\0' + repoFiles.length + '\0');
  for (const file of repoFiles) {
    digest.update(file + '\0' + fileStamp(path.join(resolved, fromPosix(file))) + '\0');
  }

  digest.update('head\0' + String(readGitHead(resolved)) + '\0');
  updateDigestFile(digest, 'workflow/VERSION', path.join(resolved, 'docs', 'subagent-workflow', 'VERSION'));
  updateDigestFile(digest, 'workflow/SPEC.md', path.join(resolved, 'docs', 'subagent-workflow', 'SPEC.md'));
  digest.update('workflowInfo\0' + JSON.stringify(readWorkflowInfo(resolved)) + '\0');
  updateDigestFile(digest, 'baseline', path.join(resolved, 'regress.baseline.json'));
  return digest.digest('hex');
}
