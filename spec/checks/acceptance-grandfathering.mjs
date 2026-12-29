#!/usr/bin/env node
/*
 * W7 (0279): grandfathering старых high-risk-приёмок без review.
 *
 * Запись generation: новые acceptance несут в notes маркер
 * `acceptance-generation=2.8.31`; старые записи его не имеют.
 *
 * Проверяет task-check-acceptance на фикстурах реального candidate-коммита:
 *  - legacy high-risk без review и без маркера — OK с WARN grandfathering;
 *  - новая high-risk без review (маркер есть) — FAIL;
 *  - high-risk с валидным review (новая и legacy) — OK;
 *  - legacy с испорченным review / подписью / без human — FAIL по причине;
 *  - medium/low не затронуты;
 *  - task-accept пишет маркер поколения в новые записи (в обе ветки notes);
 *  - W7 включена в selftest/CI.
 *
 * Проверка должна падать на 2.8.30 и зеленеть после исправления.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  spawnSyncPipeFree,
  canonicalize,
  sha256 as sha256Text,
  summarizeDecisions,
} from '../scripts/lib/common.mjs';
import { generateKeyPair, signRecord, publicKeyFingerprint } from '../scripts/sign.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'SPEC.md'))) {
  console.log('SKIP: acceptance-grandfathering относится к пакету (spec/checks), а не к развёрнутой копии');
  process.exit(0);
}

const MARKER = 'acceptance-generation=2.8.31';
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

function runChecker(file, repo, keysFile) {
  const result = spawnSyncPipeFree(process.execPath, [
    path.join(PKG, 'spec', 'scripts', 'task-check-acceptance.mjs'),
    '--file', file, '--repo', repo, '--keys', keysFile, '--task', 'docs/tasks/0001',
  ], { encoding: 'utf8', timeout: 300000 });
  return { code: result.status, out: String(result.stdout || '') + String(result.stderr || '') };
}

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-grandfathering-'));
let fixtureIndex = 0;

function makeHighFixture({ reviewer }) {
  fixtureIndex += 1;
  const root = path.join(sandbox, 'high-' + fixtureIndex);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'grandfathering@local']);
  git(repo, ['config', 'user.name', 'grandfathering']);

  const taskDir = path.join(repo, 'docs', 'tasks', '0001');
  const meta = {
    id: '0001', version: 1, title: 'фикстура high-risk', risk: 'medium', created: '2026-12-29',
    owner: 'fixture', executor: 'subagent:executor', acceptor: 'subagent:judge',
    issuedBy: { kind: 'agent', session: 'issuer-session', model: 'fixture' },
    base: 'HEAD', criteria: 'criteria.json',
    allowedPaths: ['src/**', 'docs/tasks/0001/**'],
    protectedPaths: [], redAllowDirty: ['docs/tasks/0001/**'], hashExclude: [],
    decisions: [], securityReview: false, humanSignoff: false,
  };
  if (reviewer) meta.reviewer = 'reviewer-1';
  const taskText = [
    '# Задание 0001', '', '<!-- TASK-META', JSON.stringify(meta, null, 2), '-->',
    '', '## Цель', '', 'Фикстура.', '',
  ].join('\n');
  const criteriaText = JSON.stringify({
    task: '0001',
    criteria: [{ id: 'C1', title: 't', command: 'node -e "process.exit(0)"', expect: { exitCode: 0 } }],
  }, null, 2) + '\n';
  write(path.join(taskDir, 'task.md'), taskText);
  write(path.join(taskDir, 'criteria.json'), criteriaText);
  write(path.join(repo, 'src', 'a.js'), 'export const v = 1;\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'contract']);
  const contractCommit = git(repo, ['rev-parse', 'HEAD']);

  write(path.join(repo, 'src', 'a.js'), 'export const v = 2;\n');
  const verifyText = JSON.stringify({ version: 4, kind: 'verify', allPassed: true }) + '\n';
  write(path.join(taskDir, 'verify.json'), verifyText);
  write(path.join(taskDir, 'red.json'), JSON.stringify({ version: 4, kind: 'red', redProven: true }) + '\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'candidate']);
  const candidateCommit = git(repo, ['rev-parse', 'HEAD']);
  const tree = git(repo, ['rev-parse', 'HEAD^{tree}']);

  const human = generateKeyPair();
  const keysFile = path.join(root, 'acceptors.json');
  write(keysFile, JSON.stringify({
    acceptors: [{ keyId: 'human-judge', kind: 'human', owner: 'Ирина', publicKeyPem: human.publicKeyPem }],
  }, null, 2) + '\n');
  return {
    root, repo, taskDir, contractCommit, candidateCommit, tree, keysFile, human,
    verifySha256: sha256Text(verifyText),
    taskFileSha256: sha256Text(canonicalize(fs.readFileSync(path.join(taskDir, 'task.md'), 'utf8'))),
    criteriaJsonSha256: sha256Text(canonicalize(fs.readFileSync(path.join(taskDir, 'criteria.json'), 'utf8'))),
  };
}

function baseHighRecord(fixture) {
  const acceptedAt = '2026-12-29T10:00:00.000Z';
  const fingerprint = publicKeyFingerprint(fixture.human.publicKeyPem);
  return {
    version: 6,
    status: 'accepted',
    task: '0001',
    risk: 'high',
    taskFileSha256: fixture.taskFileSha256,
    criteriaSha256: fixture.criteriaJsonSha256,
    criteriaJsonSha256: fixture.criteriaJsonSha256,
    contractCommit: fixture.contractCommit,
    baseCommit: fixture.contractCommit,
    candidateCommit: fixture.candidateCommit,
    tree: fixture.tree,
    worktreeDigest: 'a'.repeat(64),
    issuedBy: { kind: 'agent', session: 'issuer-session' },
    actor: {
      kind: 'human', session: null, model: '', host: 'h',
      keyId: 'human-judge', attestedBy: 'key',
    },
    independence: { level: 'human', separateSession: true, reportWithheld: true, keyCustody: 'human-key' },
    acceptorRun: {
      fresh: true, runKind: 'accept', nonce: 'b'.repeat(32),
      startedAt: acceptedAt, finishedAt: acceptedAt, durationMs: 1000,
      host: 'h', node: 'v24', verifySha256: fixture.verifySha256, verifyLogSha256: null,
    },
    bypasses: {},
    red: {
      baseSha: fixture.contractCommit,
      contractCommit: fixture.contractCommit,
      criteriaJsonSha256: fixture.criteriaJsonSha256,
      failed: 1, failedIds: ['C1'],
      redExpectation: { configured: true, ok: true, errors: [] },
    },
    checks: [{ id: 'C1', command: 'node -e "process.exit(0)"', exitCode: 0, durationMs: 10, passed: true }],
    acceptor: 'judge',
    acceptedAt,
    humanSignoff: true,
    signedBy: 'Ирина',
    securityReview: true,
    human: {
      id: 'human-judge',
      name: 'Ирина',
      keyId: 'human-judge',
      signedAt: acceptedAt,
      signedBy: 'Ирина',
      humanSignoff: true,
      evidence: {
        kind: 'human-key',
        algorithm: 'ed25519',
        publicKeyFingerprint: fingerprint,
        launchEvidence: false,
        acceptorNode: null,
      },
    },
    decisions: { count: 0, digest: summarizeDecisions([]).digest, assumed: [], confirmed: 0 },
    attack: null,
    releaseReady: true,
    review: null,
    reviewBinding: {
      contractCommit: fixture.contractCommit,
      taskFileSha256: fixture.taskFileSha256,
      bound: false,
      allowedBy: null,
      note: null,
    },
    reviewReceipt: null,
    notes: '',
  };
}

function withValidReview(record) {
  return {
    ...record,
    releaseReady: true,
    review: { decision: 'accepted', remarks: [] },
    reviewBinding: { ...record.reviewBinding, bound: true },
    reviewReceipt: {
      artifactSha256: 'e'.repeat(64),
      reviewer: 'reviewer-1',
      decision: 'accept',
      at: record.acceptedAt,
      review: 'review.json',
    },
  };
}

function signedRecord(record, fixture) {
  return signRecord(record, { privateKeyPem: fixture.human.privateKeyPem, keyId: 'human-judge' });
}

function writeRecord(name, record) {
  const file = path.join(sandbox, name + '.json');
  write(file, JSON.stringify(record, null, 2) + '\n');
  return file;
}

function checkFixtureCase(label, fixture, record, expect) {
  const file = writeRecord(label.replace(/[^a-z0-9]+/gi, '-'), signedRecord(record, fixture));
  const result = runChecker(file, fixture.repo, fixture.keysFile);
  if (expect.ok) {
    if (result.code !== 0) fail(label, 'ожидался exit 0: ' + result.out.trim().slice(0, 700));
    else if (expect.warn && !/grandfathering/iu.test(result.out)) fail(label, 'нет WARN grandfathering: ' + result.out.trim().slice(0, 700));
    else if (expect.noWarn && /grandfathering/iu.test(result.out)) fail(label, 'неожиданный WARN grandfathering: ' + result.out.trim().slice(0, 700));
    else pass(label);
  } else if (result.code === 0) {
    fail(label, 'ожидался отказ, получен exit 0: ' + result.out.trim().slice(0, 700));
  } else if (expect.mentions && !expect.mentions.test(result.out)) {
    fail(label, 'в отказе нет ожидаемой причины ' + expect.mentions + ': ' + result.out.trim().slice(0, 700));
  } else {
    pass(label);
  }
}

try {
  const reviewerFixture = makeHighFixture({ reviewer: true });
  const legacyFixture = makeHighFixture({ reviewer: false });

  /* 1. Legacy high-risk без review: запись без маркера и без review-полей. */
  {
    const record = baseHighRecord(legacyFixture);
    checkFixtureCase('legacy high-risk без review → OK (WARN grandfathering)', legacyFixture, record,
      { ok: true, warn: true });
  }

  /* 2. Новая high-risk без review: маркер поколения есть, review нет → FAIL. */
  {
    const record = { ...baseHighRecord(reviewerFixture), notes: MARKER };
    checkFixtureCase('новая high-risk без review → FAIL', reviewerFixture, record,
      { ok: false, mentions: /review/iu });
  }

  /* 3. Новая high-risk с валидным review → OK. */
  {
    const record = withValidReview({ ...baseHighRecord(reviewerFixture), notes: MARKER });
    checkFixtureCase('новая high-risk с валидным review → OK', reviewerFixture, record,
      { ok: true, noWarn: true });
  }

  /* 4. Legacy high-risk с валидным review → OK (review проверяется, не grandfathering). */
  {
    const record = withValidReview(baseHighRecord(reviewerFixture));
    checkFixtureCase('legacy high-risk с валидным review → OK', reviewerFixture, record,
      { ok: true, noWarn: true });
  }

  /* 5. Legacy с испорченным review: review есть, привязки/квитанции нет → FAIL. */
  {
    const record = {
      ...baseHighRecord(reviewerFixture),
      review: { decision: 'accepted', remarks: [] },
    };
    checkFixtureCase('legacy с испорченным review → FAIL', reviewerFixture, record,
      { ok: false, mentions: /reviewBinding|review\.receipt|review/iu });
  }

  /* 6. Legacy с испорченной подписью → FAIL по подписи. */
  {
    const record = baseHighRecord(legacyFixture);
    const broken = { ...signedRecord(record, legacyFixture), signature: 'A'.repeat(64) };
    const file = writeRecord('legacy-bad-signature', broken);
    const result = runChecker(file, legacyFixture.repo, legacyFixture.keysFile);
    if (result.code === 0 || !/подпис/iu.test(result.out)) {
      fail('legacy с испорченной подписью → FAIL', 'exit=' + result.code + ' ' + result.out.trim().slice(0, 700));
    } else {
      pass('legacy с испорченной подписью → FAIL');
    }
  }

  /* 7. Legacy без human-блока → FAIL по human-приёмке. */
  {
    const record = baseHighRecord(legacyFixture);
    delete record.human;
    checkFixtureCase('legacy без human → FAIL', legacyFixture, record,
      { ok: false, mentions: /human/iu });
  }

  /* 8. Medium/low не затронуты. */
  {
    const medium = {
      ...baseHighRecord(reviewerFixture),
      risk: 'medium',
      humanSignoff: false,
      securityReview: false,
      independence: { level: 'separate-session', separateSession: true, reportWithheld: true, keyCustody: 'human-key' },
    };
    checkFixtureCase('medium без review (legacy) → OK', reviewerFixture, medium, { ok: true, noWarn: true });
    const low = {
      ...baseHighRecord(reviewerFixture),
      risk: 'low',
      notes: MARKER,
      humanSignoff: false,
      securityReview: false,
      independence: { level: 'declared', separateSession: false, reportWithheld: true, keyCustody: 'human-key' },
      red: null,
    };
    checkFixtureCase('low без review (новая, с маркером) → OK', reviewerFixture, low, { ok: true, noWarn: true });
  }

  /* 9. task-accept пишет маркер поколения в новую запись (локальная low-задача). */
  {
    const root = path.join(sandbox, 'local-accept');
    const taskDir = path.join(root, 'docs', 'tasks', '0901');
    const meta = {
      id: '0901', version: 1, title: 'Локальная проверка', risk: 'low', created: '2026-12-29',
      owner: 'координатор', executor: 'subagent:coordinator', acceptor: 'subagent:judge',
      issuedBy: { kind: 'agent', session: 'session-issuer', model: 'check' },
      base: 'HEAD', allowedPaths: ['tools/**'], redAllowDirty: ['docs/tasks/0901/**'],
      decisions: [{
        id: 'D1', class: 'mechanical', question: 'q', chosen: 'c', options: ['o'],
        impact: 'internal', evidence: { kind: 'criterion', ref: 'C1' }, reversible: true,
      }],
      resultShape: { artifact: 'a', format: 'f', criterion: 'C1' },
      securityReview: false, humanSignoff: false, followUps: [],
      mode: 'light', vcs: 'none',
      checks: [{ id: 'C1', title: 'Проверка', command: 'node -e "process.exit(0)"', expect: { exitCode: 0 } }],
    };
    const taskText = [
      '# Задание 0901. Локальная проверка', '', '<!-- TASK-META', JSON.stringify(meta, null, 2), '-->', '',
      '## Цель', '', 'Проверить.', '',
      '## Что не входит', '', '1. Ничего.', '',
      '## Инварианты', '', '1. Наблюдаемо.', '',
      '## Границы знания', '', '1. Только allowedPaths.', '',
      '## Среда', '', 'node 24.', '',
      '## Критерии приёмки', '', '<!-- CRITERIA:BEGIN -->',
      '| ID | Проверка | Ожидание |', '| --- | --- | --- |',
      '| C1 | `node -e "process.exit(0)"` | `exit 0` |', '', '<!-- CRITERIA:END -->', '',
      '## Отчёт', '', 'Отчёт — критерии.', '',
      '## Коммит', '', 'Локально, без git.', '',
    ].join('\n');
    write(path.join(taskDir, 'task.md'), taskText);
    write(path.join(root, 'tools', 'a.mjs'), 'export const a = 1;\n');
    const agent = generateKeyPair();
    write(path.join(root, 'judge.key.pem'), agent.privateKeyPem);
    write(path.join(root, 'docs', 'subagent-workflow', 'workflow.config.json'), JSON.stringify({
      version: 1, tasksDir: 'docs/tasks', keysFile: 'docs/subagent-workflow/acceptors.json', logs: 'local',
    }, null, 2) + '\n');
    write(path.join(root, 'docs', 'subagent-workflow', 'acceptors.json'), JSON.stringify({
      acceptors: [{ keyId: 'agent-judge', kind: 'agent', owner: 'acceptor', publicKeyPem: agent.publicKeyPem, createdAt: '2026-12-29T00:00:00.000Z' }],
    }, null, 2) + '\n');
    const accepted = spawnSyncPipeFree(process.execPath, [
      path.join(PKG, 'spec', 'scripts', 'task-accept.mjs'),
      '--task', taskDir, '--repo', root,
      '--key', path.join(root, 'judge.key.pem'), '--key-id', 'agent-judge',
      '--deviation', 'пакет вне разрешённых корней спавна узла judge (root-not-allowed); приёмку выполняет отдельная сессия',
      '--note', 'локальная задача без git (vcs=none)',
    ], {
      cwd: root,
      encoding: 'utf8',
      timeout: 300000,
      env: { ...process.env, DSH_SESSION_ID: 'session-judge-local', DSH_MODEL: 'check' },
    });
    if (accepted.status !== 0) {
      fail('task-accept пишет маркер поколения', 'task-accept exit=' + accepted.status + ' ' + String(accepted.stdout || '') + String(accepted.stderr || ''));
    } else {
      const record = JSON.parse(fs.readFileSync(path.join(taskDir, 'acceptance.json'), 'utf8'));
      if (!String(record.notes || '').includes(MARKER)) {
        fail('task-accept пишет маркер поколения', 'notes=' + JSON.stringify(record.notes));
      } else {
        pass('task-accept пишет маркер поколения');
      }
      const checked = spawnSyncPipeFree(process.execPath, [
        path.join(PKG, 'spec', 'scripts', 'task-check-acceptance.mjs'),
        '--file', path.join(taskDir, 'acceptance.json'), '--repo', root,
        '--task', 'docs/tasks/0901',
      ], { cwd: root, encoding: 'utf8', timeout: 300000 });
      if (checked.status !== 0) {
        fail('новая low-запись с маркером проходит checker', String(checked.stdout || '') + String(checked.stderr || ''));
      } else {
        pass('новая low-запись с маркером проходит checker');
      }
    }
  }

  /* 10. Обе ветки notes в task-accept используют маркер поколения. */
  {
    const source = fs.readFileSync(path.join(PKG, 'spec', 'scripts', 'task-accept.mjs'), 'utf8');
    const calls = (source.match(/withAcceptanceGeneration\(/gu) || []).length;
    if (calls < 2) fail('task-accept: маркер поколения пишется в обе ветки notes', 'вызовов withAcceptanceGeneration: ' + calls);
    else pass('task-accept: маркер поколения пишется в обе ветки notes');
  }

  /* 11. W7 входит в штатный прогон и CI. */
  {
    const ci = fs.readFileSync(path.join(PKG, '.github', 'workflows', 'ci.yml'), 'utf8');
    const selftest = fs.readFileSync(path.join(PKG, 'spec', 'selftest.mjs'), 'utf8');
    if (/(^|\n)\s*(?:-\s*name:.*\n\s*)?run:\s*node\s+spec\/checks\/acceptance-grandfathering\.mjs/m.test(ci)) {
      pass('W7: проверка включена в CI');
    } else {
      fail('W7: проверка включена в CI', 'в ci.yml нет запуска spec/checks/acceptance-grandfathering.mjs');
    }
    if (/acceptance-grandfathering\.mjs/.test(selftest)) pass('W7: проверка упомянута в selftest');
    else fail('W7: проверка упомянута в selftest', 'spec/selftest.mjs не вызывает/не импортирует acceptance-grandfathering.mjs');
  }
} catch (error) {
  issues.push('исключение: ' + (error && error.stack ? error.stack : String(error)));
  console.log('FAIL исключение — ' + (error && error.message ? error.message : String(error)));
} finally {
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (issues.length > 0) {
  console.log('');
  console.log('ACCEPTANCE-GRANDFATHERING FAIL: ' + issues.length);
  process.exit(1);
}
console.log('');
console.log('ACCEPTANCE-GRANDFATHERING OK');
