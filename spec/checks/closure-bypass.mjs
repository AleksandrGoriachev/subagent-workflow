#!/usr/bin/env node
/*
 * W7 (0276): закрытие high-risk/успешной работы без приёмки запрещено.
 *
 * Проверяет реальный путь task-close/замка коммитов на одноразовых репозиториях:
 *  - risk=high нельзя закрыть даже без доказательств работы;
 *  - low/medium с зелёным verify или принятым review закрыть нельзя;
 *  - брошенное low/medium без признаков успеха закрывается штатно;
 *  - --delete-contract/--full не уничтожают контракт и доказательства;
 *  - guard отклоняет коммит closure.json для high-risk/успешной работы даже
 *    при guard.enabled=false и под меткой обхода;
 *  - коммит closure.json брошенного low-задания остаётся допустимым;
 *  - проверка включена в CI и selftest (штатный прогон/гейт).
 *
 * Проверка должна падать на коде до исправления (red) и зеленеть после него.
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
  console.log('SKIP: closure-bypass относится к пакету (spec/checks), а не к развёрнутой копии');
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

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-closure-bypass-'));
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
    title: 'фикстура закрытия 0276',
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
    '# Задание ' + id + '. фикстура закрытия',
    '',
    '<!-- TASK-META',
    JSON.stringify(meta, null, 2),
    '-->',
    '',
    '## Цель',
    '',
    'Одноразовая фикстура W7 closure-bypass.',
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

function tryClose(options) {
  try {
    return { ok: true, result: closeTask(options) };
  } catch (error) {
    return { ok: false, error, message: error && error.message ? error.message : String(error) };
  }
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

function guardRepo({ id, risk, files = {}, enabled = false }) {
  const repo = freshRepo();
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'closure-bypass@local']);
  git(repo, ['config', 'user.name', 'closure-bypass']);
  write(path.join(repo, 'docs', 'subagent-workflow', 'workflow.config.json'), JSON.stringify(guardConfig(enabled), null, 2) + '\n');
  makeTask(repo, id, risk, files);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--no-verify', '-m', 'base']);
  return repo;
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
  const file = path.join(repo, 'docs', 'tasks', id, 'closure.json');
  write(file, JSON.stringify(closure, null, 2) + '\n');
  git(repo, ['add', path.join('docs', 'tasks', id, 'closure.json')]);
  return file;
}

function runGuard(repo, extra = []) {
  const result = spawnSyncPipeFree(process.execPath, [
    path.join(PKG, 'spec', 'scripts', 'task-guard.mjs'), '--repo', repo, '--staged', ...extra,
  ], { encoding: 'utf8', timeout: 120000 });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

try {
  /* 1. risk=high нельзя закрыть даже без доказательств работы. */
  {
    const repo = freshRepo();
    const dir = makeTask(repo, '0001', 'high');
    const r = tryClose({ repo, taskDir: dir, status: 'closed', reason: 'брошено', by: 'fixture' });
    if (r.ok || fs.existsSync(path.join(dir, 'closure.json'))) fail('high-risk без доказательств не закрывается', r.ok ? 'closure.json записан' : '');
    else pass('high-risk без доказательств не закрывается');
  }

  /* 2. risk=high с зелёным verify тоже не закрывается. */
  {
    const repo = freshRepo();
    const dir = makeTask(repo, '0002', 'high', { 'verify.json': verifyRecord(true) });
    const r = tryClose({ repo, taskDir: dir, status: 'superseded', reason: 'заменено', by: 'fixture' });
    if (r.ok || fs.existsSync(path.join(dir, 'closure.json'))) fail('high-risk с зелёным verify не закрывается', r.ok ? 'closure.json записан' : '');
    else pass('high-risk с зелёным verify не закрывается');
  }

  /* 3. low с зелёным verify — успешная работа, закрывать без приёмки нельзя. */
  {
    const repo = freshRepo();
    const dir = makeTask(repo, '0003', 'low', { 'verify.json': verifyRecord(true) });
    const r = tryClose({ repo, taskDir: dir, status: 'closed', reason: 'не будем принимать', by: 'fixture' });
    if (r.ok || fs.existsSync(path.join(dir, 'closure.json'))) fail('low с зелёным verify не закрывается', r.ok ? 'closure.json записан' : '');
    else pass('low с зелёным verify не закрывается');
  }

  /* 4. medium с принятым review — успешная работа, закрывать без приёмки нельзя. */
  {
    const repo = freshRepo();
    const dir = makeTask(repo, '0004', 'medium', { 'review.json': { decision: 'accepted', remarks: [] } });
    const r = tryClose({ repo, taskDir: dir, status: 'closed', reason: 'не будем принимать', by: 'fixture' });
    if (r.ok || fs.existsSync(path.join(dir, 'closure.json'))) fail('medium с принятым review не закрывается', r.ok ? 'closure.json записан' : '');
    else pass('medium с принятым review не закрывается');
  }

  /* 5. Брошенное low без признаков успеха закрывается штатно и пишет аудит. */
  {
    const repo = freshRepo();
    const dir = makeTask(repo, '0005', 'low', { 'verify.json': verifyRecord(false) });
    const r = tryClose({
      repo, taskDir: dir, status: 'superseded', reason: 'брошено до доработки', by: 'fixture',
      successor: '0099', at: '2026-12-29T10:10:00.000Z',
    });
    const closureFile = path.join(dir, 'closure.json');
    const audit = path.join(repo, 'docs', 'subagent-workflow', 'audit', 'task-closures.jsonl');
    const auditOk = fs.existsSync(audit) && fs.readFileSync(audit, 'utf8').includes('"task":"0005"');
    if (!r.ok || !fs.existsSync(closureFile) || !auditOk) fail('брошенное low закрывается штатно', r.ok ? 'нет closure/аудита' : r.message);
    else pass('брошенное low закрывается штатно');
  }

  /* 6. Брошенное medium без признаков успеха тоже закрывается. */
  {
    const repo = freshRepo();
    const dir = makeTask(repo, '0006', 'medium');
    const r = tryClose({ repo, taskDir: dir, status: 'closed', reason: 'снято с работ', by: 'fixture' });
    if (!r.ok || !fs.existsSync(path.join(dir, 'closure.json'))) fail('брошенное medium закрывается штатно', r.ok ? 'нет closure.json' : r.message);
    else pass('брошенное medium закрывается штатно');
  }

  /* 7. Флаги удаления запрещены: контракт и доказательства остаются. */
  {
    const repo = freshRepo();
    const dir = makeTask(repo, '0007', 'low', {
      'verify.json': verifyRecord(false),
      'verify.log': 'сырой лог проверки\n',
      'attack.json': '{}\n',
    });
    const first = tryClose({
      repo, taskDir: dir, status: 'closed', reason: 'брошено', by: 'fixture', deleteContract: true,
    });
    const second = tryClose({
      repo, taskDir: dir, status: 'closed', reason: 'брошено', by: 'fixture', deleteContract: true, full: true,
    });
    const kept = ['task.md', 'criteria.json', 'criteria.lock', 'verify.json', 'verify.log', 'attack.json']
      .every((name) => fs.existsSync(path.join(dir, name)));
    const noClosure = !fs.existsSync(path.join(dir, 'closure.json'));
    if (first.ok || second.ok || !kept || !noClosure) {
      fail('--delete-contract/--full не удаляют доказательства',
        'first=' + (first.ok ? 'ok' : first.message) + ' second=' + (second.ok ? 'ok' : second.message) + ' kept=' + kept + ' noClosure=' + noClosure);
    } else {
      pass('--delete-contract/--full не удаляют доказательства');
    }
  }

  /* 8. guard при guard.enabled=false отклоняет коммит закрытия high-risk/успешной работы. */
  {
    const repo = guardRepo({ id: '0008', risk: 'high', files: { 'verify.json': verifyRecord(true) }, enabled: false });
    stageClosure(repo, '0008');
    const result = runGuard(repo);
    if (result.code !== 1 || !/closure\.json/.test(result.out)) {
      fail('guard отклоняет закрытие high-risk при guard.enabled=false', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 500));
    } else {
      pass('guard отклоняет закрытие high-risk при guard.enabled=false');
    }
  }

  /* 9. Коммит closure.json брошенного low-задания остаётся допустимым. */
  {
    const repo = guardRepo({ id: '0009', risk: 'low', files: { 'verify.json': verifyRecord(false) }, enabled: false });
    stageClosure(repo, '0009');
    const result = runGuard(repo);
    if (result.code !== 0) {
      fail('брошенное low-задание можно закрыть коммитом', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 500));
    } else {
      pass('брошенное low-задание можно закрыть коммитом');
    }
  }

  /* 10. Метка обхода не прикрывает закрытие high-risk/успешной работы. */
  {
    const repo = guardRepo({ id: '0010', risk: 'medium', files: { 'review.json': { decision: 'accepted', remarks: [] } }, enabled: false });
    stageClosure(repo, '0010');
    const result = runGuard(repo, ['--message', 'hotfix [workflow-bypass: закрытие без приёмки]']);
    if (result.code !== 1) {
      fail('метка обхода не прикрывает закрытие успешной работы', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 500));
    } else {
      pass('метка обхода не прикрывает закрытие успешной работы');
    }
  }

  /* 11. W7 входит в штатный прогон и CI. */
  {
    const ci = fs.readFileSync(path.join(PKG, '.github', 'workflows', 'ci.yml'), 'utf8');
    const selftest = fs.readFileSync(path.join(PKG, 'spec', 'selftest.mjs'), 'utf8');
    if (/(^|\n)\s*(?:-\s*name:.*\n\s*)?run:\s*node\s+spec\/checks\/closure-bypass\.mjs/m.test(ci)) {
      pass('W7: проверка включена в CI');
    } else {
      fail('W7: проверка включена в CI', 'в .github/workflows/ci.yml нет запуска spec/checks/closure-bypass.mjs');
    }
    if (/closure-bypass\.mjs/.test(selftest)) {
      pass('W7: проверка упомянута в selftest');
    } else {
      fail('W7: проверка упомянута в selftest', 'spec/selftest.mjs не вызывает/не импортирует closure-bypass.mjs');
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
  console.log('CLOSURE-BYPASS FAIL: ' + issues.length);
  process.exit(1);
}
console.log('');
console.log('CLOSURE-BYPASS OK');
