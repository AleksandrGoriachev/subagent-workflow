#!/usr/bin/env node
/*
 * W7 (0278): удаление признаков успеха не должно открывать закрытие без приёмки.
 *
 * Проверяет task-guard и task-close на одноразовых git-репозиториях:
 *  - удаление зелёного verify.json вместе с добавлением closure.json в одном
 *    коммите (staged и через --range) — коммит закрытия отклоняется;
 *  - удаление accepted review.json/review.receipt.json вместе с closure.json —
 *    отклоняется;
 *  - удаление verify.json отдельным предшествующим коммитом — закрытие
 *    отклоняется по истории;
 *  - task-close не закрывает успешную работу, если evidence удалён из рабочего
 *    дерева (до или после коммита удаления) — смотрит git-историю/HEAD;
 *  - контроль: брошенная low/medium без признаков успеха (в т.ч. с незелёным
 *    verify) закрывается штатно;
 *  - high-risk по-прежнему закрыть нельзя;
 *  - проверка включена в CI и selftest (штатный прогон/гейт).
 *
 * Проверка должна падать на коде 2.8.29 и зеленеть после исправления.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';
import { closeTask } from '../scripts/task-close.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'SPEC.md'))) {
  console.log('SKIP: closure-history-bypass относится к пакету (spec/checks), а не к развёрнутой копии');
  process.exit(0);
}

const issues = [];
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => {
  issues.push(name + (detail ? ' — ' + String(detail).slice(0, 1000) : ''));
  console.log('FAIL ' + name + (detail ? ' — ' + String(detail).slice(0, 1000) : ''));
};

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function git(repo, args) {
  const result = spawnSyncPipeFree('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 120000 });
  if (result.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + String(result.stderr || ''));
  return String(result.stdout || '').trim();
}

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-closure-history-'));
let caseIndex = 0;
function freshRepo() {
  caseIndex += 1;
  const repo = path.join(sandbox, 'repo-' + caseIndex);
  fs.mkdirSync(repo, { recursive: true });
  return repo;
}

function taskMd(id, risk, extra = {}) {
  const meta = {
    id,
    version: 1,
    title: 'фикстура истории закрытия 0278',
    risk,
    created: '2026-12-29',
    owner: 'фикстура',
    executor: 'subagent:executor',
    acceptor: 'subagent:judge',
    base: 'HEAD',
    criteria: 'criteria.json',
    allowedPaths: ['src/**', 'docs/tasks/' + id + '/**'],
    protectedPaths: [],
    redAllowDirty: ['docs/tasks/' + id + '/**'],
    hashExclude: ['artifacts/**'],
    decisions: [],
    securityReview: false,
    humanSignoff: false,
    ...extra,
  };
  return [
    '# Задание ' + id + '. фикстура истории закрытия',
    '',
    '<!-- TASK-META',
    JSON.stringify(meta, null, 2),
    '-->',
    '',
    '## Цель',
    '',
    'Одноразовая фикстура W7 closure-history-bypass.',
    '',
  ].join('\n');
}

function makeTask(repo, id, risk, files = {}) {
  const dir = path.join(repo, 'docs', 'tasks', id);
  fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, 'task.md'), taskMd(id, risk));
  write(path.join(dir, 'criteria.json'), JSON.stringify({
    task: id,
    criteria: [{ id: 'C1', title: 'фикстура', command: 'node -e "process.exit(0)"', expect: { exitCode: 0 } }],
  }, null, 2) + '\n');
  write(path.join(dir, 'criteria.lock'), '{}\n');
  for (const [name, value] of Object.entries(files)) {
    write(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
  }
  return dir;
}

function verifyRecord(allPassed) {
  return {
    version: 4,
    kind: 'verify',
    allPassed,
    failed: allPassed ? 0 : 1,
    executed: 1,
    results: [{ id: 'C1', exitCode: allPassed ? 0 : 1, passed: allPassed }],
  };
}

function reviewRecord() {
  return { decision: 'accepted', remarks: [] };
}

function reviewReceipt() {
  return {
    artifactSha256: 'b'.repeat(64),
    reviewer: 'reviewer-1',
    decision: 'accept',
    at: '2026-12-29T10:00:00.000Z',
    review: 'review.json',
  };
}

function guardConfig(enabled) {
  return {
    version: 1,
    tasksDir: 'docs/tasks',
    keysFile: 'docs/subagent-workflow/acceptors.json',
    logs: 'local',
    policy: { decisions: 'fail', coverage: 'fail', attack: 'off', roles: { modelFamily: 'warn' } },
    models: {},
    roles: {},
    guard: { enabled, mode: 'fail', allow: [], bypassMarker: 'workflow-bypass' },
  };
}

function gitRepo({ id, risk, files = {}, enabled = false }) {
  const repo = freshRepo();
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'closure-history@local']);
  git(repo, ['config', 'user.name', 'closure-history']);
  write(path.join(repo, 'docs', 'subagent-workflow', 'workflow.config.json'), JSON.stringify(guardConfig(enabled), null, 2) + '\n');
  const dir = makeTask(repo, id, risk, files);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--no-verify', '-m', 'base']);
  return { repo, dir, base: git(repo, ['rev-parse', 'HEAD']) };
}

function removeFile(repo, id, name) {
  fs.rmSync(path.join(repo, 'docs', 'tasks', id, name), { force: true });
  git(repo, ['add', 'docs/tasks/' + id + '/' + name]);
}

function stageClosure(repo, id) {
  const closure = {
    version: 1,
    task: id,
    status: 'closed',
    reason: 'фикстура: закрытие без приёмки',
    by: 'fixture',
    at: '2026-12-29T10:00:00.000Z',
    successor: null,
    evidence: [],
  };
  write(path.join(repo, 'docs', 'tasks', id, 'closure.json'), JSON.stringify(closure, null, 2) + '\n');
  git(repo, ['add', 'docs/tasks/' + id + '/closure.json']);
}

function runGuard(repo, extra = []) {
  const result = spawnSyncPipeFree(process.execPath, [
    path.join(PKG, 'spec', 'scripts', 'task-guard.mjs'), '--repo', repo, '--staged', ...extra,
  ], { encoding: 'utf8', timeout: 120000 });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

function runGuardRange(repo, range) {
  const result = spawnSyncPipeFree(process.execPath, [
    path.join(PKG, 'spec', 'scripts', 'task-guard.mjs'), '--repo', repo, '--range', range,
  ], { encoding: 'utf8', timeout: 120000 });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

function tryClose(options) {
  try {
    return { ok: true, result: closeTask(options) };
  } catch (error) {
    return { ok: false, error, message: error && error.message ? error.message : String(error) };
  }
}

try {
  /* 1. Удаление зелёного verify + closure в одном staged-коммите. */
  {
    const { repo } = gitRepo({ id: '0001', risk: 'medium', files: { 'verify.json': verifyRecord(true) }, enabled: false });
    removeFile(repo, '0001', 'verify.json');
    stageClosure(repo, '0001');
    const result = runGuard(repo);
    if (result.code !== 1 || !/closure\.json/.test(result.out)) {
      fail('guard: удаление зелёного verify + closure в одном staged-коммите', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 600));
    } else {
      pass('guard: удаление зелёного verify + closure в одном staged-коммите');
    }
  }

  /* 2. Тот же обход готовым коммитом: --range видит историю. */
  {
    const { repo, base } = gitRepo({ id: '0002', risk: 'medium', files: { 'verify.json': verifyRecord(true) }, enabled: true });
    removeFile(repo, '0002', 'verify.json');
    stageClosure(repo, '0002');
    git(repo, ['commit', '-q', '--no-verify', '-m', 'delete green verify and close']);
    const result = runGuardRange(repo, base + '..HEAD');
    if (result.code !== 1 || !/closure\.json/.test(result.out)) {
      fail('guard --range: удаление зелёного verify + closure в одном коммите', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 600));
    } else {
      pass('guard --range: удаление зелёного verify + closure в одном коммите');
    }
  }

  /* 3. Удаление accepted review + квитанции вместе с closure. */
  {
    const { repo } = gitRepo({
      id: '0003', risk: 'medium', enabled: false,
      files: { 'review.json': reviewRecord(), 'review.receipt.json': reviewReceipt() },
    });
    removeFile(repo, '0003', 'review.json');
    removeFile(repo, '0003', 'review.receipt.json');
    stageClosure(repo, '0003');
    const result = runGuard(repo);
    if (result.code !== 1 || !/closure\.json/.test(result.out)) {
      fail('guard: удаление accepted review + closure', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 600));
    } else {
      pass('guard: удаление accepted review + closure');
    }
  }

  /* 4. Удаление verify отдельным предшествующим коммитом. */
  {
    const { repo } = gitRepo({ id: '0004', risk: 'low', files: { 'verify.json': verifyRecord(true) }, enabled: false });
    removeFile(repo, '0004', 'verify.json');
    git(repo, ['commit', '-q', '--no-verify', '-m', 'delete green verify']);
    stageClosure(repo, '0004');
    const result = runGuard(repo);
    if (result.code !== 1 || !/closure\.json/.test(result.out)) {
      fail('guard: удаление verify отдельным коммитом перед closure', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 600));
    } else {
      pass('guard: удаление verify отдельным коммитом перед closure');
    }
  }

  /* 5. Контроль: брошенная low с незелёным verify закрывается штатно. */
  {
    const { repo } = gitRepo({ id: '0005', risk: 'low', files: { 'verify.json': verifyRecord(false) }, enabled: false });
    stageClosure(repo, '0005');
    const result = runGuard(repo);
    if (result.code !== 0) {
      fail('guard: брошенная low с незелёным verify закрывается', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 600));
    } else {
      pass('guard: брошенная low с незелёным verify закрывается');
    }
  }

  /* 6. High-risk по-прежнему закрыть нельзя. */
  {
    const { repo } = gitRepo({ id: '0006', risk: 'high', files: { 'verify.json': verifyRecord(true) }, enabled: false });
    stageClosure(repo, '0006');
    const result = runGuard(repo);
    if (result.code !== 1) {
      fail('guard: high-risk по-прежнему не закрывается', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 600));
    } else {
      pass('guard: high-risk по-прежнему не закрывается');
    }
  }

  /* 7. task-close: evidence удалён из рабочего дерева, но остался в HEAD. */
  {
    const { repo, dir } = gitRepo({ id: '0007', risk: 'medium', files: { 'verify.json': verifyRecord(true) }, enabled: false });
    fs.rmSync(path.join(dir, 'verify.json'), { force: true });
    const r = tryClose({ repo, taskDir: dir, status: 'closed', reason: 'брошено после удаления verify', by: 'fixture' });
    if (r.ok || fs.existsSync(path.join(dir, 'closure.json'))) {
      fail('task-close: успешная работа не закрывается после удаления evidence из дерева', r.ok ? 'closure.json записан' : '');
    } else {
      pass('task-close: успешная работа не закрывается после удаления evidence из дерева');
    }
  }

  /* 8. task-close: evidence удалён и закоммичен, история всё равно его помнит. */
  {
    const { repo, dir } = gitRepo({ id: '0008', risk: 'medium', files: { 'verify.json': verifyRecord(true) }, enabled: false });
    removeFile(repo, '0008', 'verify.json');
    git(repo, ['commit', '-q', '--no-verify', '-m', 'delete green verify']);
    const r = tryClose({ repo, taskDir: dir, status: 'closed', reason: 'брошено после коммита удаления verify', by: 'fixture' });
    if (r.ok || fs.existsSync(path.join(dir, 'closure.json'))) {
      fail('task-close: успешная работа не закрывается после коммита удаления evidence', r.ok ? 'closure.json записан' : '');
    } else {
      pass('task-close: успешная работа не закрывается после коммита удаления evidence');
    }
  }

  /* 9. Контроль task-close: брошенная low с незелёным verify закрывается. */
  {
    const { repo, dir } = gitRepo({ id: '0009', risk: 'low', files: { 'verify.json': verifyRecord(false) }, enabled: false });
    const r = tryClose({ repo, taskDir: dir, status: 'closed', reason: 'брошено', by: 'fixture' });
    if (!r.ok || !fs.existsSync(path.join(dir, 'closure.json'))) {
      fail('task-close: брошенная low без успеха закрывается', r.ok ? 'нет closure.json' : r.message);
    } else {
      pass('task-close: брошенная low без успеха закрывается');
    }
  }

  /* 10. W7 входит в штатный прогон и CI. */
  {
    const ci = fs.readFileSync(path.join(PKG, '.github', 'workflows', 'ci.yml'), 'utf8');
    const selftest = fs.readFileSync(path.join(PKG, 'spec', 'selftest.mjs'), 'utf8');
    if (/(^|\n)\s*(?:-\s*name:.*\n\s*)?run:\s*node\s+spec\/checks\/closure-history-bypass\.mjs/m.test(ci)) {
      pass('W7: проверка включена в CI');
    } else {
      fail('W7: проверка включена в CI', 'в .github/workflows/ci.yml нет запуска spec/checks/closure-history-bypass.mjs');
    }
    if (/closure-history-bypass\.mjs/.test(selftest)) {
      pass('W7: проверка упомянута в selftest');
    } else {
      fail('W7: проверка упомянута в selftest', 'spec/selftest.mjs не вызывает/не импортирует closure-history-bypass.mjs');
    }
  }
} catch (error) {
  issues.push('исключение: ' + (error && error.stack ? error.stack : String(error)));
  console.log('FAIL исключение — ' + (error && error.message ? error.message : String(error)));
} finally {
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (issues.length > 0) {
  console.log('');
  console.log('CLOSURE-HISTORY-BYPASS FAIL: ' + issues.length);
  process.exit(1);
}
console.log('');
console.log('CLOSURE-HISTORY-BYPASS OK');
