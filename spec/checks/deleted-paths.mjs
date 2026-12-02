#!/usr/bin/env node
/*
 * 0237: пути удаления и переименования не теряются, а отсутствие файла не валит digest.
 *
 * Дефект 1 (structure--34, п.3): `diffPaths` брал `git diff --name-only`, а при
 * включённом детектировании переименований git печатает для пары D/A только
 * НОВЫЙ путь. Множество путей задания теряло исчезающий путь, кандидат приёмки
 * собирался без удаления — задача, которая удаляет или переименовывает файл,
 * не могла притащить это удаление в кандидата штатным путём.
 *
 * Дефект 2 (structure--34, п.4): `computeWorktreeDigest` звал sha256File на
 * каждый `git ls-files` без проверки существования; отслеживаемый, но удалённый
 * в рабочем дереве файл давал ENOENT и валил verify. Лечится тем же правилом,
 * что уже стоит рядом (:137): нет файла — путь в digest идёт маркером, а не
 * падением.
 *
 * Фикстура: временный git-репозиторий с одним коммитом. Проверки:
 *   c1 — переименование видно ДВУМЯ путями (старый и новый);
 *   c2 — удаление, не поставленное в индекс, тоже попадает в пути задания;
 *   c3 — digest считается при удалённом из рабочего дерева файле и меняется;
 *   c4 — digest стабилен, когда дерево не менялось.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'SPEC.md'))) {
  console.log('SKIP: проверка относится к пакету (spec/checks), а не к развёрнутой копии');
  process.exit(0);
}

let failed = 0;
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => { failed += 1; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); };

function run(cmd, args, cwd) {
  const result = spawnSyncPipeFree(cmd, args, { cwd, encoding: 'utf8' });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-deleted-paths-'));
try {
  run('git', ['init', '-q'], repo);
  run('git', ['config', 'user.email', 'paths@local'], repo);
  run('git', ['config', 'user.name', 'paths'], repo);
  fs.mkdirSync(path.join(repo, 'presets'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'presets', 'worker-1.json'), '{"id":"worker-1"}\n');
  fs.writeFileSync(path.join(repo, 'presets', 'keep.json'), '{"id":"keep"}\n');
  fs.writeFileSync(path.join(repo, 'note.txt'), 'note\n');
  run('git', ['add', '-A'], repo);
  run('git', ['commit', '-q', '-m', 'init'], repo);
  const base = String(run('git', ['rev-parse', 'HEAD'], repo).out).trim();

  const { diffPaths } = await import(pathToFileURL(path.join(PKG, 'spec', 'scripts', 'lib', 'common', 'git-status.mjs')).href);
  const { computeWorktreeDigest } = await import(pathToFileURL(path.join(PKG, 'spec', 'scripts', 'lib', 'common', 'lock.mjs')).href);

  /* c1: переименование — оба пути; реализация обязана либо отключить renames, либо разобрать D/R. */
  run('git', ['mv', 'presets/worker-1.json', 'presets/adviser-1.json'], repo);
  const renamed = diffPaths(repo, base);
  const hasOld = renamed.includes('presets/worker-1.json');
  const hasNew = renamed.includes('presets/adviser-1.json');
  if (hasOld && hasNew) pass('c1: переименование видно старым и новым путём');
  else fail('c1: переименование видно старым и новым путём', 'пути: ' + JSON.stringify(renamed));

  /* c2: удаление без стейджа — путь входит в множество. */
  fs.rmSync(path.join(repo, 'note.txt'));
  const afterDelete = diffPaths(repo, base);
  if (afterDelete.includes('note.txt')) pass('c2: удаление без стейджа попадает в пути задания');
  else fail('c2: удаление без стейджа попадает в пути задания', 'пути: ' + JSON.stringify(afterDelete));

  /* c3: digest не падает на отслеживаемом-но-удалённом пути и меняется. */
  const taskDir = path.join(repo, 'docs', 'tasks', '0237');
  fs.mkdirSync(taskDir, { recursive: true });
  const before = computeWorktreeDigest(repo, taskDir, { hashExclude: [] });
  fs.rmSync(path.join(repo, 'presets', 'keep.json'));
  let after = null;
  try {
    after = computeWorktreeDigest(repo, taskDir, { hashExclude: [] });
  } catch (error) {
    fail('c3: digest не падает на удалённом файле', error && error.message ? error.message : String(error));
  }
  if (after !== null) {
    if (after !== before) pass('c3: digest меняется, когда отслеживаемый файл удалён');
    else fail('c3: digest меняется, когда отслеживаемый файл удалён', 'digest не изменился');
  }

  /* c4: digest стабилен без изменений дерева. */
  const again = computeWorktreeDigest(repo, taskDir, { hashExclude: [] });
  if (after !== null && again === after) pass('c4: digest стабилен на неизменном дереве');
  else fail('c4: digest стабилен на неизменном дереве', String(again).slice(0, 16) + ' != ' + String(after).slice(0, 16));
} catch (error) {
  fail('фикстура', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed > 0) { console.log(''); console.log('DELETED-PATHS FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('DELETED-PATHS OK');
