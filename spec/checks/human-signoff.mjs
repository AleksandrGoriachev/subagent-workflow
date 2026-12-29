#!/usr/bin/env node
/*
 * W7 (0273): high-risk human-signoff для acceptorNode-задачи без DSH launch-evidence.
 *
 * Проверяет реальный путь task-accept/check-acceptance на одноразовом git-репозитории:
 *  - high-risk task с acceptorNode=judge принимает human-ключ + --human без DSH-сессии,
 *    без launch-записи и без --node/--deviation;
 *  - agent-ключ и human-ключ без --human отклоняются, acceptance.json не создаётся;
 *  - запись содержит human {id,name,keyId,signedAt,signedBy,humanSignoff,evidence};
 *  - task-check-acceptance принимает эту запись;
 *  - схема записи знает human и требует его для risk=high;
 *  - medium/high (не high) поведение не меняется: acceptance по-прежнему проверяет
 *    launch-evidence и не получает human-обход.
 *
 * Проверка должна падать на коде до исправления (red) и зеленеть после него.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSyncPipeFree } from '../scripts/lib/common.mjs';
import { generateKeyPair } from '../scripts/sign.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(HERE, '..', '..');
if (!fs.existsSync(path.join(PKG, 'spec', 'SPEC.md'))) {
  console.log('SKIP: human-signoff относится к пакету (spec/checks), а не к развёрнутой копии');
  process.exit(0);
}

const issues = [];
const pass = (name) => console.log('PASS ' + name);
const fail = (name, detail) => {
  issues.push(name + (detail ? ' — ' + String(detail).slice(0, 1000) : ''));
  console.log('FAIL ' + name + (detail ? ' — ' + String(detail).slice(0, 1000) : ''));
};

function exec(command, args, options = {}) {
  const result = spawnSyncPipeFree(command, args, {
    cwd: options.cwd || PKG,
    env: options.env || process.env,
    encoding: 'utf8',
    timeout: options.timeoutMs || 300000,
  });
  return {
    code: result.status,
    out: String(result.stdout || '') + String(result.stderr || ''),
  };
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function git(repo, args, options = {}) {
  const result = exec('git', ['-C', repo, ...args], { cwd: repo, ...options });
  if (result.code !== 0) throw new Error('git ' + args.join(' ') + ': ' + result.out.trim());
  return String(result.out || '').trim();
}

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-human-signoff-'));
const repo = path.join(sandbox, 'repo');
const keysDir = path.join(sandbox, 'keys');
const launchStore = path.join(sandbox, 'launch');
const installed = path.join(repo, 'docs', 'subagent-workflow');
const taskDir = path.join(repo, 'docs', 'tasks', '0001');
const env = { ...process.env, WF_LAUNCH_STORE: launchStore };
for (const key of ['DSH_SESSION_ID', 'WF_ACTOR_SESSION', 'DSH_MODEL', 'WF_ACTOR_MODEL', 'TASK_ACTOR_SESSION', 'TASK_ACTOR_MODEL']) delete env[key];
let sandboxRoot = null;

try {
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(launchStore, { recursive: true });
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.email', 'human-signoff@local']);
  git(repo, ['config', 'user.name', 'human-signoff']);

  const init = exec(process.execPath, [
    path.join(PKG, 'spec', 'scripts', 'init.mjs'), '--repo', repo, '--force',
    '--key-out', keysDir, '--key-id', 'agent-test',
  ], { cwd: PKG, env });
  if (init.code !== 0) throw new Error('init: ' + init.out.trim());

  const acceptorsPath = path.join(installed, 'acceptors.json');
  const acceptors = JSON.parse(fs.readFileSync(acceptorsPath, 'utf8'));
  const human = generateKeyPair();
  const humanKeyFile = path.join(keysDir, 'human-test.key.pem');
  fs.writeFileSync(humanKeyFile, human.privateKeyPem);
  acceptors.acceptors.push({
    keyId: 'human-test',
    kind: 'human',
    owner: 'Тест Человек',
    publicKeyPem: human.publicKeyPem,
  });
  fs.writeFileSync(acceptorsPath, JSON.stringify(acceptors, null, 2) + '\n');

  // База до контракта: файл, который работник изменит. Контрактный коммит не должен
  // тащить разрешённый к правке файл: guard проверяет контракт по protectedPaths.
  write(path.join(repo, 'src', 'flag.txt'), 'old\n');
  git(repo, ['add', 'src/flag.txt']);
  git(repo, ['commit', '-q', '--no-verify', '-m', 'fixture: base']);

  const meta = {
    id: '0001',
    version: 1,
    title: 'fixture: high-risk human signoff',
    risk: 'high',
    created: '2026-12-24',
    owner: 'фикстура',
    executor: 'subagent:executor',
    acceptor: 'subagent:judge',
    reviewer: 'reviewer-1',
    acceptorNode: 'judge',
    issuedBy: { kind: 'agent', session: 'issuer-session', model: 'fixture' },
    base: 'HEAD',
    criteria: 'criteria.json',
    resultShape: { artifact: 'src/flag.txt', format: 'text', criterion: 'C1' },
    allowedPaths: ['src/flag.txt', 'docs/tasks/0001/**'],
    protectedPaths: [],
    redAllowDirty: ['docs/tasks/0001/**'],
    hashExclude: ['artifacts/**'],
    decisions: [],
    securityReview: true,
    humanSignoff: true,
    followUps: [],
  };
  const criteria = {
    task: '0001',
    setup: [],
    teardown: [],
    redExpect: {
      mustFail: ['C1'],
      mustPass: ['C2'],
      reasonWindow: 25,
      reasons: { C1: 'FLAG-OLD' },
    },
    criteria: [
      {
        id: 'C1',
        title: 'flag обновлён',
        command: 'node docs/tasks/0001/checks/c1.mjs',
        cwd: '.',
        covers: ['src/flag.txt'],
        timeoutMs: 60000,
        expect: { exitCode: 0, stdoutContains: 'FLAG-NEW' },
        tags: ['fast'],
      },
      {
        id: 'C2',
        title: 'негативная проверка: запрещённое значение отсутствует',
        command: 'node docs/tasks/0001/checks/c2.mjs',
        cwd: '.',
        covers: ['src/flag.txt'],
        timeoutMs: 60000,
        expect: { exitCode: 0, stdoutContains: 'GUARD-OK' },
        tags: ['fast', 'negative'],
      },
    ],
  };
  const taskMd = [
    '# Задание 0001. fixture: high-risk human signoff',
    '',
    '<!-- TASK-META',
    JSON.stringify(meta, null, 2),
    '-->',
    '',
    '## Цель',
    '',
    'Одноразовая фикстура для проверки high-risk human-signoff.',
    '',
    '## Что не входит',
    '',
    '1. Ничего, кроме src/flag.txt.',
    '',
    '## Инварианты',
    '',
    '1. src/flag.txt находится в allowedPaths.',
    '',
    '## Границы знания',
    '',
    '1. Фикстура создаётся проверкой human-signoff и не является продуктовым заданием.',
    '',
    '## Среда',
    '',
    'node 24; одноразовый git-репозиторий.',
    '',
    '## Отчёт',
    '',
    'Критерии C1/C2 и verify.log.',
    '',
    '## Коммит',
    '',
    'Только после записи о приёмке.',
    '',
    '<!-- CRITERIA:BEGIN -->',
    '## Критерии приёмки',
    '',
    '| ID | Проверка | Ожидание |',
    '| --- | --- | --- |',
    '| C1 | `node docs/tasks/0001/checks/c1.mjs` | exit 0 `FLAG-NEW` |',
    '| C2 | `node docs/tasks/0001/checks/c2.mjs` | exit 0 `GUARD-OK` |',
    '<!-- CRITERIA:END -->',
    '',
  ].join('\n');
  write(path.join(taskDir, 'task.md'), taskMd);
  write(path.join(taskDir, 'criteria.json'), JSON.stringify(criteria, null, 2) + '\n');
  write(path.join(taskDir, 'checks', 'c1.mjs'), "import fs from 'node:fs';\nconst s = fs.readFileSync('src/flag.txt', 'utf8').trim();\nif (s === 'new') console.log('FLAG-NEW');\nelse { console.log('FLAG-OLD'); process.exit(1); }\n");
  write(path.join(taskDir, 'checks', 'c2.mjs'), "import fs from 'node:fs';\nconst s = fs.readFileSync('src/flag.txt', 'utf8').trim();\nif (s.includes('forbidden')) { console.log('GUARD-BAD'); process.exit(1); }\nconsole.log('GUARD-OK');\n");

  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--no-verify', '-m', 'task 0001: контракт (фикстура)']);
  const contractCommit = git(repo, ['rev-parse', 'HEAD']);

  const nodeAt = (script, args, options = {}) => exec(
    process.execPath,
    [path.join(installed, 'scripts', script), ...args],
    { cwd: repo, env: options.env || env, timeoutMs: options.timeoutMs || 300000 },
  );
  const actor = { env };

  let r = nodeAt('task-hash.mjs', ['--task', 'docs/tasks/0001', '--write'], actor);
  if (r.code !== 0) throw new Error('task-hash: ' + r.out.trim());
  r = nodeAt('task-lint.mjs', ['--task', 'docs/tasks/0001', '--strict'], actor);
  if (r.code !== 0) throw new Error('task-lint: ' + r.out.trim());
  r = nodeAt('task-red.mjs', ['--task', 'docs/tasks/0001', '--base', 'HEAD'], actor);
  if (r.code !== 0) throw new Error('task-red: ' + r.out.trim());
  pass('fixture: red пройден (C1 падает, C2 проходит)');

  write(path.join(repo, 'src', 'flag.txt'), 'new\n');
  r = nodeAt('task-verify.mjs', ['--task', 'docs/tasks/0001'], actor);
  if (r.code !== 0) throw new Error('task-verify: ' + r.out.trim());
  pass('fixture: verify после работы C1/C2 зелёный');

  const acceptancePath = path.join(taskDir, 'acceptance.json');
  const baseAccept = ['--task', 'docs/tasks/0001', '--acceptor', 'judge'];
  const agentKeyFile = path.join(keysDir, 'agent-test.key.pem');

  /*
   * 0276: high-risk принимается только с независимым ревью. Ревьюер объявлен
   * в TASK-META, review.json привязан к контракту, квитанция связывает байты
   * review.json с ревьюером. Для негатива без --review файлы уже на месте:
   * отказ должен следовать из обязательности ревью, а не из отсутствия файла.
   */
  const lock = JSON.parse(fs.readFileSync(path.join(taskDir, 'criteria.lock'), 'utf8'));
  const reviewPath = path.join(taskDir, 'review.json');
  fs.writeFileSync(reviewPath, JSON.stringify({
    decision: 'accepted',
    remarks: [],
    contractCommit,
    taskFileSha256: lock.taskFileSha256,
  }, null, 2) + '\n');
  const reviewBytes = fs.readFileSync(reviewPath);
  fs.writeFileSync(path.join(taskDir, 'review.receipt.json'), JSON.stringify({
    artifactSha256: crypto.createHash('sha256').update(reviewBytes).digest('hex'),
    reviewer: 'reviewer-1',
    decision: 'accept',
    at: new Date().toISOString(),
    review: 'review.json',
  }, null, 2) + '\n');

  // Негатив 1: agent-ключ не обходит human-гейт. Даём ему валидную launch-запись,
  // чтобы он дошёл до проверки независимости/риска, а не упал из-за её отсутствия.
  const runHash = crypto.createHash('sha256').update(path.resolve(repo)).digest('hex').slice(0, 12);
  const launchesDir = path.join(launchStore, 'runs', runHash);
  fs.mkdirSync(launchesDir, { recursive: true });
  fs.writeFileSync(path.join(launchesDir, 'launches.jsonl'), JSON.stringify({
    v: 1, runId: 'agent-run-1', at: new Date().toISOString(), root: repo, task: '0001',
    node: 'judge', childId: 'judge-session', provider: 'fixture', model: 'fixture', depth: 1, state: 'started',
  }) + '\n');
  r = nodeAt('task-accept.mjs', [
    ...baseAccept, '--review', reviewPath, '--key', agentKeyFile, '--key-id', 'agent-test', '--human', 'Агент',
  ], { env: { ...env, DSH_SESSION_ID: 'judge-session' } });
  if (r.code === 0) fail('agent-ключ отклонён', 'task-accept exit 0');
  else if (fs.existsSync(acceptancePath)) fail('agent-ключ отклонён', 'acceptance.json создан');
  else pass('agent-ключ отклонён, acceptance.json не создан');

  // Негатив 2: human-ключ без --human.
  r = nodeAt('task-accept.mjs', [
    ...baseAccept, '--review', reviewPath, '--key', humanKeyFile, '--key-id', 'human-test',
  ], actor);
  if (r.code === 0) fail('human-ключ без --human отклонён', 'task-accept exit 0');
  else if (fs.existsSync(acceptancePath)) fail('human-ключ без --human отклонён', 'acceptance.json создан');
  else pass('human-ключ без --human отклонён, acceptance.json не создан');

  // Негатив 3: high-risk без --review отклоняется (ревью обязательно).
  r = nodeAt('task-accept.mjs', [
    ...baseAccept, '--key', humanKeyFile, '--key-id', 'human-test', '--human', 'Тест Человек',
  ], actor);
  if (r.code === 0) fail('high-risk без независимого review отклонён', 'task-accept exit 0');
  else if (fs.existsSync(acceptancePath)) fail('high-risk без независимого review отклонён', 'acceptance.json создан');
  else pass('high-risk без независимого review отклонён, acceptance.json не создан');
  /* На базовом коде негатив может создать запись — убираем её, чтобы позитив шёл с чистого листа. */
  if (fs.existsSync(acceptancePath)) fs.rmSync(acceptancePath, { force: true });

  // Позитив: human-ключ + --human, acceptorNode=judge, без DSH-сессии и launch-записи.
  r = nodeAt('task-accept.mjs', [
    ...baseAccept, '--review', reviewPath, '--key', humanKeyFile, '--key-id', 'human-test', '--human', 'Тест Человек',
  ], actor);
  if (r.code !== 0) {
    fail('high-risk human-signoff без launch-evidence', r.out.trim());
  } else {
    pass('high-risk human-signoff без launch-evidence принят');
    const record = JSON.parse(fs.readFileSync(acceptancePath, 'utf8'));
    const humanBlock = record.human || {};
    const evidence = humanBlock.evidence || {};
    const checks = [
      ['top-level humanSignoff=true', record.humanSignoff === true],
      ['top-level signedBy', record.signedBy === 'Тест Человек'],
      ['actor.kind=human', record.actor && record.actor.kind === 'human'],
      ['actor.keyId=human-test', record.actor && record.actor.keyId === 'human-test'],
      ['keyId=human-test', record.keyId === 'human-test'],
      ['acceptedAt ISO', typeof record.acceptedAt === 'string' && !Number.isNaN(Date.parse(record.acceptedAt))],
      ['human.id=human-test', humanBlock.id === 'human-test'],
      ['human.name=Тест Человек', humanBlock.name === 'Тест Человек'],
      ['human.keyId=human-test', humanBlock.keyId === 'human-test'],
      ['human.signedBy=Тест Человек', humanBlock.signedBy === 'Тест Человек'],
      ['human.signedAt===acceptedAt', humanBlock.signedAt === record.acceptedAt],
      ['human.humanSignoff=true', humanBlock.humanSignoff === true],
      ['human.evidence.kind=human-key', evidence.kind === 'human-key'],
      ['human.evidence.algorithm=ed25519', evidence.algorithm === 'ed25519'],
      ['human.evidence.launchEvidence=false', evidence.launchEvidence === false],
      ['human.evidence.acceptorNode=judge', evidence.acceptorNode === 'judge'],
      ['human.evidence.publicKeyFingerprint', /^[0-9a-f]{16}$/.test(String(evidence.publicKeyFingerprint || ''))],
      ['human.evidence.fingerprint matches record', evidence.publicKeyFingerprint === record.publicKeyFingerprint],
      ['actor.node не подставлен', !(record.actor && record.actor.node)],
      ['review.decision=accepted', record.review && record.review.decision === 'accepted'],
      ['reviewBinding.bound=true', record.reviewBinding && record.reviewBinding.bound === true],
      ['reviewReceipt.reviewer=reviewer-1', record.reviewReceipt && record.reviewReceipt.reviewer === 'reviewer-1'],
    ];
    for (const [name, ok] of checks) {
      if (ok) pass('acceptance: ' + name);
      else fail('acceptance: ' + name, JSON.stringify({ human: humanBlock, actor: record.actor, humanSignoff: record.humanSignoff, signedBy: record.signedBy }));
    }

    const check = nodeAt('task-check-acceptance.mjs', [
      '--file', 'docs/tasks/0001/acceptance.json', '--repo', '.',
      '--keys', 'docs/subagent-workflow/acceptors.json', '--task', 'docs/tasks/0001',
    ], actor);
    if (check.code === 0 && /check-acceptance: запись корректна/.test(check.out)) pass('task-check-acceptance принимает human-signoff');
    else fail('task-check-acceptance принимает human-signoff', check.out.trim());

    const schema = JSON.parse(fs.readFileSync(path.join(PKG, 'spec', 'templates', 'acceptance.schema.json'), 'utf8'));
    const humanSchema = schema.properties && schema.properties.human;
    const required = humanSchema && Array.isArray(humanSchema.required) ? humanSchema.required : [];
    const high = (schema.allOf || []).find((rule) => rule && rule.if && rule.if.properties
      && rule.if.properties.risk && rule.if.properties.risk.const === 'high');
    const highRequiresHuman = Boolean(high && high.then && Array.isArray(high.then.required) && high.then.required.includes('human'));
    if (humanSchema && ['id', 'name', 'keyId', 'signedAt', 'signedBy', 'humanSignoff', 'evidence'].every((key) => required.includes(key)) && highRequiresHuman) {
      pass('схема: human объявлен и требуется для risk=high');
    } else {
      fail('схема: human объявлен и требуется для risk=high', JSON.stringify({ humanSchema: Boolean(humanSchema), required, highRequiresHuman }));
    }
  }

  /*
   * Medium-контроль: тот же acceptorNode=judge, но risk=medium и без humanSignoff.
   * Human-ключ + --human не должен получить обход launch-evidence: low/medium не меняются.
   * Фикстура использует отдельную задачу, чтобы не трогать принятое 0001.
   */
  const mediumDir = path.join(repo, 'docs', 'tasks', '0002');
  write(path.join(repo, 'src', 'medium.txt'), 'old\n');
  git(repo, ['add', 'src/medium.txt']);
  git(repo, ['commit', '-q', '--no-verify', '-m', 'fixture: medium base']);
  const mediumMeta = {
    ...meta,
    id: '0002',
    title: 'fixture: medium acceptorNode',
    risk: 'medium',
    acceptorNode: 'judge',
    allowedPaths: ['src/medium.txt', 'docs/tasks/0002/**'],
    redAllowDirty: ['docs/tasks/0002/**'],
    securityReview: false,
    humanSignoff: false,
  };
  const mediumCriteria = {
    task: '0002',
    setup: [],
    teardown: [],
    redExpect: {
      mustFail: ['C1'],
      mustPass: ['C2'],
      reasonWindow: 25,
      reasons: { C1: 'FLAG-OLD' },
    },
    criteria: [
      {
        id: 'C1',
        title: 'medium flag обновлён',
        command: 'node docs/tasks/0002/checks/c1.mjs',
        cwd: '.',
        covers: ['src/medium.txt'],
        timeoutMs: 60000,
        expect: { exitCode: 0, stdoutContains: 'FLAG-NEW' },
        tags: ['fast'],
      },
      {
        id: 'C2',
        title: 'medium negative',
        command: 'node docs/tasks/0002/checks/c2.mjs',
        cwd: '.',
        covers: ['src/medium.txt'],
        timeoutMs: 60000,
        expect: { exitCode: 0, stdoutContains: 'GUARD-OK' },
        tags: ['fast', 'negative'],
      },
    ],
  };
  const mediumMd = [
    '# Задание 0002. fixture: medium acceptorNode',
    '',
    '<!-- TASK-META',
    JSON.stringify(mediumMeta, null, 2),
    '-->',
    '',
    '## Цель',
    '',
    'Одноразовая фикстура: medium не должен получить human-обход launch-evidence.',
    '',
    '## Что не входит',
    '',
    '1. Ничего, кроме src/medium.txt.',
    '',
    '## Инварианты',
    '',
    '1. medium остаётся без human-обхода.',
    '',
    '## Границы знания',
    '',
    '1. Фикстура создаётся проверкой human-signoff.',
    '',
    '## Среда',
    '',
    'node 24; одноразовый git-репозиторий.',
    '',
    '## Отчёт',
    '',
    'Критерии C1/C2 и verify.log.',
    '',
    '## Коммит',
    '',
    'Только после записи о приёмке.',
    '',
    '<!-- CRITERIA:BEGIN -->',
    '## Критерии приёмки',
    '',
    '| ID | Проверка | Ожидание |',
    '| --- | --- | --- |',
    '| C1 | `node docs/tasks/0002/checks/c1.mjs` | exit 0 `FLAG-NEW` |',
    '| C2 | `node docs/tasks/0002/checks/c2.mjs` | exit 0 `GUARD-OK` |',
    '<!-- CRITERIA:END -->',
    '',
  ].join('\n');
  write(path.join(mediumDir, 'task.md'), mediumMd);
  write(path.join(mediumDir, 'criteria.json'), JSON.stringify(mediumCriteria, null, 2) + '\n');
  write(path.join(mediumDir, 'checks', 'c1.mjs'), "import fs from 'node:fs';\nconst s = fs.readFileSync('src/medium.txt', 'utf8').trim();\nif (s === 'new') console.log('FLAG-NEW');\nelse { console.log('FLAG-OLD'); process.exit(1); }\n");
  write(path.join(mediumDir, 'checks', 'c2.mjs'), "import fs from 'node:fs';\nconsole.log('GUARD-OK');\n");
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '--no-verify', '-m', 'task 0002: контракт (фикстура)']);
  r = nodeAt('task-hash.mjs', ['--task', 'docs/tasks/0002', '--write'], actor);
  if (r.code !== 0) throw new Error('medium task-hash: ' + r.out.trim());
  r = nodeAt('task-lint.mjs', ['--task', 'docs/tasks/0002', '--strict'], actor);
  if (r.code !== 0) throw new Error('medium task-lint: ' + r.out.trim());
  r = nodeAt('task-red.mjs', ['--task', 'docs/tasks/0002', '--base', 'HEAD'], actor);
  if (r.code !== 0) throw new Error('medium task-red: ' + r.out.trim());
  write(path.join(repo, 'src', 'medium.txt'), 'new\n');
  r = nodeAt('task-verify.mjs', ['--task', 'docs/tasks/0002'], actor);
  if (r.code !== 0) throw new Error('medium task-verify: ' + r.out.trim());
  r = nodeAt('task-accept.mjs', [
    '--task', 'docs/tasks/0002', '--acceptor', 'judge',
    '--key', humanKeyFile, '--key-id', 'human-test', '--human', 'Тест Человек',
  ], actor);
  if (r.code === 0) fail('medium: human + acceptorNode без launch-evidence НЕ обходится', 'task-accept exit 0');
  else pass('medium: human + acceptorNode без launch-evidence по-прежнему отклонён');

  /*
   * W7: проверка обязана быть в штатном наборе, а не только в задаче.
   * CI запускает её как отдельный шаг, selftest — как вложенную проверку.
   */
  const ciText = fs.readFileSync(path.join(PKG, '.github', 'workflows', 'ci.yml'), 'utf8');
  const selftestText = fs.readFileSync(path.join(PKG, 'spec', 'selftest.mjs'), 'utf8');
  if (/(^|\n)\s*(?:-\s*name:.*\n\s*)?run:\s*node\s+spec\/checks\/human-signoff\.mjs/m.test(ciText)) {
    pass('W7: проверка включена в CI');
  } else {
    fail('W7: проверка включена в CI', 'в .github/workflows/ci.yml нет запуска spec/checks/human-signoff.mjs');
  }
  if (/human-signoff\.mjs/.test(selftestText)) {
    pass('W7: проверка упомянута в selftest');
  } else {
    fail('W7: проверка упомянута в selftest', 'spec/selftest.mjs не вызывает/не импортирует human-signoff.mjs');
  }
} catch (error) {
  issues.push('исключение: ' + (error && error.stack ? error.stack : String(error)));
  console.log('FAIL исключение — ' + (error && error.message ? error.message : String(error)));
} finally {
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch { /* ignore */ }
}

if (issues.length > 0) {
  console.log('');
  console.log('HUMAN-SIGNOFF FAIL: ' + issues.length);
  process.exit(1);
}
console.log('');
console.log('HUMAN-SIGNOFF OK');
