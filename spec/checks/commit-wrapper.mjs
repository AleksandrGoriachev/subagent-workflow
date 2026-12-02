#!/usr/bin/env node
/*
 * 0219: обёртка коммита обязана доезжать до развёрнутой копии.
 *
 * Дефект 1 отчёта desktop-backend: enforcement.processPolicy=fail включён, а
 * tools/commit.ps1 есть только в репозитории пакета — init копирует spec/**, где
 * каталога tools/ не было. Политика отклоняет любой прямой git commit, обёртки нет,
 * работа встаёт. Проверка: после init файл на месте, обёртка коммитит с меткой обхода
 * и отказывает без индекса; политику не ослабляем.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'SPEC.md'))) {
  console.log('SKIP: проверка относится к пакету (spec/checks), а не к развёрнутой копии');
  process.exit(0);
}

let failed = 0;
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => { failed += 1; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); };

function run(cmd, args, cwd, env, timeout = 600000) {
  const result = spawnSyncPipeFree(cmd, args, { cwd, encoding: 'utf8', env: env || process.env, timeout });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-commit-wrapper-'));
const keys = repo + '-keys';
try {
  run('git', ['init', '-q'], repo);
  run('git', ['config', 'user.email', 'wrapper@local'], repo);
  run('git', ['config', 'user.name', 'wrapper'], repo);
  const init = run(process.execPath, [path.join(PKG, 'spec', 'scripts', 'init.mjs'), '--repo', repo, '--force', '--key-out', keys], PKG);
  if (init.code !== 0) throw new Error('init: ' + init.out.trim().slice(-500));
  run('git', ['add', '-A'], repo);
  run('git', ['commit', '-q', '-m', 'init [workflow-bypass: фикстура проверки]'], repo);

  /*
   * 0234: обёртка выбирается по платформе — .ps1 на Windows, .sh на POSIX.
   * Проверяется та, что работает здесь: на WSL pwsh нет, и требовать .ps1
   * значило бы сделать проверку непроходимой на Linux.
   */
  const posix = process.platform !== 'win32';
  const wrapperName = posix ? 'commit.sh' : 'commit.ps1';
  const runWrapper = (message, timeout) => (posix
    ? run('sh', [wrapper, message], repo, process.env, timeout)
    : run('pwsh', ['-NoProfile', '-File', wrapper, message], repo, process.env, timeout));
  const wrapper = path.join(repo, 'docs', 'subagent-workflow', 'tools', wrapperName);
  if (!fs.existsSync(wrapper)) fail('c1: обёртка появляется после init', 'нет docs/subagent-workflow/tools/' + wrapperName);
  else {
    pass('c1: обёртка появляется после init (' + wrapperName + ')');
    fs.writeFileSync(path.join(repo, 'note.txt'), 'x\n');
    run('git', ['add', 'note.txt'], repo);
    const ok = runWrapper('проверка: коммит через обёртку [workflow-bypass: фикстура проверки]', 300000);
    if (ok.code !== 0) fail('c1: обёртка коммитит с меткой обхода', 'exit=' + ok.code + ' ' + ok.out.trim().slice(-400));
    else {
      const head = run('git', ['log', '-1', '--pretty=%s'], repo);
      if (!/обёртку/u.test(head.out)) fail('c1: коммит создан обёрткой', head.out.trim());
      else pass('c1: обёртка коммитит с меткой обхода');
    }
    const empty = runWrapper('x', 120000);
    if (empty.code !== 2) fail('c1: пустой индекс — код 2', 'exit=' + empty.code + ' ' + empty.out.trim().slice(-200));
    else pass('c1: пустой индекс — отказ кодом 2');
  }
  /*
   * 0234: выпуск обязан выбирать обёртку по платформе. Иначе release.mjs зовёт
   * pwsh на Linux и падает на первом же шаге — уже после зелёной приёмки.
   */
  const release = fs.readFileSync(path.join(PKG, 'tools', 'release.mjs'), 'utf8');
  const picksByPlatform = /process\.platform === 'win32'/u.test(release)
    && /commit\.ps1/u.test(release) && /commit\.sh/u.test(release);
  if (!picksByPlatform) fail('c2: release.mjs выбирает обёртку по платформе', 'нет ветки win32/posix с обеими обёртками');
  else pass('c2: release.mjs выбирает обёртку по платформе');
} catch (error) {
  fail('фикстура', error && error.message ? error.message : String(error));
} finally {
  try { fs.rmSync(repo, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(keys, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (failed > 0) { console.log(''); console.log('COMMIT-WRAPPER FAIL: ' + failed); process.exit(1); }
console.log('');
console.log('COMMIT-WRAPPER OK');
