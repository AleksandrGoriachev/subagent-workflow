#!/usr/bin/env node
/*
 * 0281 (2.8.33): evidence, которое git игнорирует и которого поэтому нет в
 * accepted candidate, проверяется по локальному файлу только с точным хешем из
 * подписанной acceptance.
 *
 * Повод — arduino-sim: `docs/tasks/` в .gitignore, verify.json/verify.log не
 * попадают в candidate, но task-check-acceptance требует их в кандидате.
 *
 * W7:
 *  - ignored verify.json/verify.log/attack.json отсутствуют в candidate,
 *    локальные файлы совпадают с подписанными хешами -> OK + WARN;
 *  - локальный хеш не совпал или файла нет -> FAIL;
 *  - НЕигнорируемый отсутствующий файл -> FAIL (fallback не применяется);
 *  - metadata/HEAD-параметры не сломаны.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  spawnSyncPipeFree,
  canonicalize,
  sha256,
  summarizeDecisions,
} from '../scripts/lib/common.mjs';
import { generateKeyPair, signRecord } from '../scripts/sign.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec'))) {
  console.log('SKIP: ignored-evidence-fallback относится к пакету, а не к развёрнутой копии');
  process.exit(0);
}

const CHECKER = path.join(PKG, 'spec', 'scripts', 'task-check-acceptance.mjs');
const issues = [];
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => {
  issues.push(name + (detail ? ' — ' + String(detail).slice(0, 1000) : ''));
  console.log('FAIL ' + name + (detail ? ' — ' + String(detail).slice(0, 1000) : ''));
};

const EXPECTED = {
  verify: '{"version":4,"allPassed":true}\n',
  verifyLog: 'verify log: all pass\n',
  attack: '{"findings":{"unresolved":0}}\n',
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

function runChecker(acceptanceFile, repo, keysFile, extra = []) {
  const result = spawnSyncPipeFree(process.execPath, [
    CHECKER, '--file', acceptanceFile, '--repo', repo, '--keys', keysFile,
    '--task', 'docs/tasks/0001', ...extra,
  ], { encoding: 'utf8', timeout: 120000 });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

function fixture({ ignore = true, local = {}, commitAcceptance = false } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-ignored-evidence-'));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'ignored-evidence@local']);
  git(repo, ['config', 'user.name', 'ignored-evidence']);

  const keys = generateKeyPair();
  const keysFile = path.join(base, 'acceptors.json');
  write(keysFile, JSON.stringify({
    acceptors: [{ keyId: 'agent-main', kind: 'agent', owner: 'judge', publicKeyPem: keys.publicKeyPem }],
  }, null, 2) + '\n');

  const taskDir = path.join(repo, 'docs', 'tasks', '0001');
  const taskText = [
    '# Задание 0001', '',
    '<!-- TASK-META',
    JSON.stringify({
      id: '0001', risk: 'low', executor: 'subagent:executor', acceptor: 'subagent:judge', decisions: [],
    }, null, 2),
    '-->', '', '## Цель', '', 'Фикстура ignored evidence.', '',
  ].join('\n');
  const criteriaText = JSON.stringify({ task: '0001', criteria: [] }, null, 2) + '\n';
  write(path.join(repo, '.gitignore'), ignore ? 'docs/tasks/\n' : 'dist/\n');
  write(path.join(taskDir, 'task.md'), taskText);
  write(path.join(taskDir, 'criteria.json'), criteriaText);
  write(path.join(repo, 'src', 'a.js'), 'export const v = 1;\n');
  git(repo, ['add', '.gitignore', 'src/a.js']);
  git(repo, ['add', '-f', 'docs/tasks/0001/task.md', 'docs/tasks/0001/criteria.json']);
  git(repo, ['commit', '-q', '-m', 'contract']);
  const contractCommit = git(repo, ['rev-parse', 'HEAD']);
  write(path.join(repo, 'src', 'a.js'), 'export const v = 2;\n');
  git(repo, ['add', 'src/a.js']);
  git(repo, ['commit', '-q', '-m', 'candidate']);
  const candidateCommit = git(repo, ['rev-parse', 'HEAD']);
  const tree = git(repo, ['rev-parse', 'HEAD^{tree}']);

  const localContents = { ...EXPECTED, ...local };
  const evidence = [
    ['verify', 'verify.json'],
    ['verifyLog', 'verify.log'],
    ['attack', 'attack.json'],
  ];
  for (const [key, name] of evidence) {
    if (localContents[key] === null) continue;
    write(path.join(taskDir, name), localContents[key]);
  }

  const acceptedAt = '2026-12-29T14:00:00.000Z';
  const record = {
    version: 6,
    status: 'accepted',
    task: '0001',
    risk: 'low',
    taskFileSha256: sha256(canonicalize(taskText)),
    criteriaSha256: sha256(criteriaText),
    criteriaJsonSha256: sha256(canonicalize(criteriaText)),
    contractCommit,
    baseCommit: contractCommit,
    candidateCommit,
    tree,
    worktreeDigest: 'a'.repeat(64),
    issuedBy: { kind: 'agent', session: 'issuer-session' },
    actor: {
      kind: 'agent', session: 'acceptor-session', model: 'm', host: 'h',
      keyId: 'agent-main', attestedBy: 'env', node: 'judge',
    },
    independence: {
      level: 'declared', separateSession: false, reportWithheld: true, keyCustody: 'agent-key',
    },
    acceptorRun: {
      fresh: true, runKind: 'accept', nonce: 'b'.repeat(32),
      startedAt: acceptedAt, finishedAt: acceptedAt, durationMs: 60000,
      host: 'h', node: 'v24',
      verifySha256: sha256(EXPECTED.verify),
      verifyLogSha256: sha256(EXPECTED.verifyLog),
    },
    bypasses: {},
    checks: [],
    acceptor: 'judge',
    acceptedAt,
    humanSignoff: false,
    signedBy: null,
    securityReview: false,
    decisions: { count: 0, digest: summarizeDecisions([]).digest, assumed: [], confirmed: 0 },
    attack: {
      sha256: sha256(EXPECTED.attack),
      attestation: 'declared',
      session: 'critic-session',
      level: 'different-family',
      findings: { unresolved: 0 },
    },
    releaseReady: true,
    notes: '',
  };
  const acceptanceFile = path.join(taskDir, 'acceptance.json');
  write(acceptanceFile, JSON.stringify(signRecord(record, {
    privateKeyPem: keys.privateKeyPem, keyId: 'agent-main',
  }), null, 2) + '\n');

  let metadataCommit = null;
  if (commitAcceptance) {
    git(repo, ['add', '-f', 'docs/tasks/0001/acceptance.json']);
    git(repo, ['commit', '-q', '-m', 'acceptance metadata']);
    metadataCommit = git(repo, ['rev-parse', 'HEAD']);
  }
  return { base, repo, taskDir, acceptanceFile, keysFile, metadataCommit };
}

function check(name, opts, validate) {
  const f = fixture(opts);
  try {
    const result = runChecker(f.acceptanceFile, f.repo, f.keysFile, opts.extra || []);
    const problem = validate(result, f);
    if (problem) fail(name, problem);
    else pass(name);
  } finally {
    fs.rmSync(f.base, { recursive: true, force: true });
  }
}

/* 1. Ignored evidence отсутствует в кандидате, но локально совпадает: OK + WARN. */
check('ignored verify.json/verify.log/attack.json: локально совпало -> OK+WARN', {}, (result) => {
  if (result.code !== 0) return 'ожидался exit 0: ' + result.out.trim().slice(0, 800);
  for (const name of ['verify.json', 'verify.log', 'attack.json']) {
    if (!new RegExp(name.replace('.', '\\.') + ' отсутствует в кандидате, но игнорируется git', 'u').test(result.out)) {
      return 'нет WARN fallback для ' + name + ': ' + result.out.trim().slice(0, 800);
    }
  }
  return null;
});

/* 2. Игнорируемый verify.json есть, но хеш не совпал -> FAIL. */
check('ignored verify.json: хеш не совпал -> FAIL', { local: { verify: '{"tampered":true}\n' } }, (result) => {
  if (result.code === 0) return 'ожидался отказ: ' + result.out.trim().slice(0, 800);
  if (!/verifySha256 не совпадает с локальным verify\.json/u.test(result.out)) {
    return 'отказ не назвал локальный verify.json: ' + result.out.trim().slice(0, 800);
  }
  return null;
});

/* 3. Игнорируемый verify.json отсутствует и локально -> FAIL. */
check('ignored verify.json: файла нет -> FAIL', { local: { verify: null } }, (result) => {
  if (result.code === 0) return 'ожидался отказ: ' + result.out.trim().slice(0, 800);
  if (!/verify\.json/u.test(result.out)) return 'отказ не назвал verify.json: ' + result.out.trim().slice(0, 800);
  return null;
});

/* 4. Игнорируемый verify.log: хеш не совпал -> FAIL. */
check('ignored verify.log: хеш не совпал -> FAIL', { local: { verifyLog: 'tampered log\n' } }, (result) => {
  if (result.code === 0) return 'ожидался отказ: ' + result.out.trim().slice(0, 800);
  if (!/verifyLogSha256 не совпадает с локальным verify\.log/u.test(result.out)) {
    return 'отказ не назвал локальный verify.log: ' + result.out.trim().slice(0, 800);
  }
  return null;
});

/* 5. Игнорируемый verify.log отсутствует и локально -> FAIL. */
check('ignored verify.log: файла нет -> FAIL', { local: { verifyLog: null } }, (result) => {
  if (result.code === 0) return 'ожидался отказ: ' + result.out.trim().slice(0, 800);
  if (!/verify\.log/u.test(result.out)) return 'отказ не назвал verify.log: ' + result.out.trim().slice(0, 800);
  return null;
});

/* 6. Игнорируемый attack.json: хеш не совпал -> FAIL. */
check('ignored attack.json: хеш не совпал -> FAIL', { local: { attack: '{"tampered":1}\n' } }, (result) => {
  if (result.code === 0) return 'ожидался отказ: ' + result.out.trim().slice(0, 800);
  if (!/attack\.sha256 не совпадает с локальным attack\.json/u.test(result.out)) {
    return 'отказ не назвал локальный attack.json: ' + result.out.trim().slice(0, 800);
  }
  return null;
});

/* 7. Игнорируемый attack.json отсутствует и локально -> FAIL. */
check('ignored attack.json: файла нет -> FAIL', { local: { attack: null } }, (result) => {
  if (result.code === 0) return 'ожидался отказ: ' + result.out.trim().slice(0, 800);
  if (!/attack\.json/u.test(result.out)) return 'отказ не назвал attack.json: ' + result.out.trim().slice(0, 800);
  return null;
});

/* 8. НЕигнорируемые пути: fallback запрещён, отсутствие в кандидате — ошибка. */
check('неигнорируемые verify/verify.log/attack: fallback не применяется', { ignore: false }, (result) => {
  if (result.code === 0) return 'ожидался отказ: ' + result.out.trim().slice(0, 800);
  const missing = ['verify.json', 'verify.log', 'attack.json'].every(
    (name) => result.out.includes('запись ссылается на ' + name + ', но его нет в кандидате'),
  );
  if (!missing) return 'отказ не назвал отсутствие verify.json/verify.log/attack.json: ' + result.out.trim().slice(0, 800);
  if (/использован локальный файл|игнорируется git/u.test(result.out)) {
    return 'неигнорируемый файл принят fallback: ' + result.out.trim().slice(0, 800);
  }
  return null;
});

/* 9. metadata/HEAD-параметры: fallback не ломает проверку metadata-коммита. */
{
  const f = fixture({ commitAcceptance: true });
  try {
    const byHead = runChecker(f.acceptanceFile, f.repo, f.keysFile, ['--metadata', 'HEAD']);
    if (byHead.code !== 0 || !/verify\.json отсутствует в кандидате, но игнорируется git/u.test(byHead.out)) {
      fail('metadata/HEAD: fallback + --metadata HEAD', 'exit=' + byHead.code + ' ' + byHead.out.trim().slice(0, 800));
    } else if (/metadata-коммит не проверялся|metadata-коммит меняет не только/u.test(byHead.out)) {
      fail('metadata/HEAD: fallback + --metadata HEAD', 'metadata-коммит не принят: ' + byHead.out.trim().slice(0, 800));
    } else {
      pass('metadata/HEAD: fallback + --metadata HEAD');
    }
    const bySha = runChecker(f.acceptanceFile, f.repo, f.keysFile, ['--metadata', f.metadataCommit]);
    if (bySha.code !== 0) {
      fail('metadata: fallback + --metadata <sha>', 'exit=' + bySha.code + ' ' + bySha.out.trim().slice(0, 800));
    } else {
      pass('metadata: fallback + --metadata <sha>');
    }
  } finally {
    fs.rmSync(f.base, { recursive: true, force: true });
  }
}

if (issues.length > 0) {
  console.log('');
  console.log('IGNORED-EVIDENCE-FALLBACK FAIL: ' + issues.length);
  process.exit(1);
}
console.log('');
console.log('IGNORED-EVIDENCE-FALLBACK OK');
