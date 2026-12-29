#!/usr/bin/env node
/*
 * Проверка записи о приёмке (acceptance.json версии 4).
 *
 * Запускается в CI и при аудите. Приватных ключей не требует: подпись
 * проверяется публичным ключом, закреплённым в acceptors.json.
 *
 * Проверяет: подпись, актора и сессии, уровень независимости против риска,
 * свежесть прогона, красный по ожиданию, кандидатный коммит и хеши файлов,
 * отсутствие записи в кандидате, чистоту metadata-коммита.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadAcceptors, verifyRecord, publicKeyFingerprint, readJsonFile, selectAcceptorEntry } from './sign.mjs';
import { canonicalize, sha256 as sha256Text, loadConfig, summarizeDecisions, evaluateEffects, spawnSyncPipeFree, attributionGap } from './lib/common.mjs';
import { policyOf, modelLevel, familyOf, applyLevel } from './lib/policy.mjs';
import { assessIndependence, LEVEL_RANK, requiredLevel } from './actor.mjs';
import { validateReview } from './lib/review.mjs';
import { normalizeReviewer } from './lib/review-receipt.mjs';
import { acceptanceGeneration } from './lib/acceptance-policy.mjs';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { out[a.slice(2)] = next; i += 1; }
      else out[a.slice(2)] = true;
    } else out._.push(a);
  }
  return out;
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function git(repo, args, { buffer = false } = {}) {
  const r = spawnSyncPipeFree('git', ['-C', repo, ...args], { encoding: buffer ? 'buffer' : 'utf8' });
  if (r.error || r.status !== 0) {
    const detail = r.stderr === undefined || r.stderr === null ? '' : String(r.stderr);
    const message = detail.trim() !== '' ? detail : (r.error && r.error.message ? r.error.message : '');
    throw new Error('git ' + args.join(' ') + ': ' + String(message).trim());
  }
  return r.stdout;
}

function gitTry(repo, args) {
  try { return git(repo, args); } catch { return null; }
}

function fileAt(repo, rev, rel) {
  try {
    return git(repo, ['show', rev + ':' + rel], { buffer: true });
  } catch {
    return null;
  }
}

function insideRoot(root, target) {
  const rel = path.relative(root, target);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/*
 * 0281: evidence, которое git игнорирует и которого нет в candidate. Берём
 * его только из рабочего дерева и только для untracked ignored пути — той же
 * дисциплиной, что ignoredPaths в task-accept (check-ignore не годится: он
 * считает игнорируемым и отслеживаемый путь). Реальный путь обязан остаться
 * внутри repo. Хеш сверяет вызывающий; без совпадения это не доказательство.
 */
function ignoredLocalEvidence(repo, taskRel, name) {
  const root = path.resolve(String(repo || ''));
  const target = path.resolve(root, taskRel, name);
  if (!insideRoot(root, target)) return null;
  let realRoot;
  let realTarget;
  try {
    realRoot = fs.realpathSync(root);
    realTarget = fs.realpathSync(target);
  } catch {
    return null;
  }
  if (!insideRoot(realRoot, realTarget)) return null;
  const rel = path.relative(root, target).split(path.sep).join('/');
  const listed = gitTry(repo, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', rel]);
  if (listed === null) return null;
  if (!String(listed).split(/\r?\n/u).map((line) => line.trim()).includes(rel)) return null;
  try {
    return fs.readFileSync(realTarget);
  } catch {
    return null;
  }
}

/*
 * Candidate-файл первичен. Только при его отсутствии, если evidence реально
 * ignored, допускается локальный файл — и только с тем же подписанным sha256.
 */
function checkEvidenceFile({
  repo, candidate, taskRel, name, expected, missingMessage,
  candidateMismatchMessage, localMismatchMessage, fallbackWarning,
}) {
  const inCandidate = fileAt(repo, candidate, taskRel + '/' + name);
  if (inCandidate) {
    if (sha256Buffer(inCandidate) !== expected) note(candidateMismatchMessage);
    return;
  }
  const local = ignoredLocalEvidence(repo, taskRel, name);
  if (!local) {
    note(missingMessage);
    return;
  }
  if (sha256Buffer(local) !== expected) {
    note(localMismatchMessage);
    return;
  }
  warnings.push(fallbackWarning);
}

const argv = parseArgs(process.argv.slice(2));
if (argv.help) {
  console.log('Usage: task-check-acceptance.mjs --file <acceptance.json> --repo <dir> --keys <acceptors.json>');
  console.log('       [--task <путь к каталогу задания>] [--json]');
  console.log('       [--metadata <sha>] — коммит, который добавил acceptance.json поверх кандидата.');
  console.log('       Сверяйте не по HEAD: после приёмки поверх идут обычные коммиты.');
  process.exit(0);
}

const errors = [];
const warnings = [];
/** Версия инструмента из замка: subagent-workflow/2.6.29 → [2,6,29]. */
function toolVersionAtLeast(tool, need) {
  const match = String(tool).match(/(\d+)\.(\d+)\.(\d+)/u);
  if (!match) return false;
  const actual = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let index = 0; index < 3; index += 1) {
    if (actual[index] !== need[index]) return actual[index] > need[index];
  }
  return true;
}
const note = (message) => errors.push(message);

const nonEmptyText = (value) => typeof value === 'string' && value.trim() !== '';

/*
 * 0273 (2.8.27): high-risk human-приёмка. Блок human обязателен для risk=high
 * и должен сходиться с верхнеуровневой записью: id/keyId — ключ подписи,
 * name/signedBy — человек, signedAt — acceptedAt, evidence — человеческий ключ
 * без DSH launch-evidence. Один top-level humanSignoff доказательством не
 * считается.
 */
function checkHumanSignoff(record) {
  const human = record.human;
  if (!human || typeof human !== 'object' || Array.isArray(human)) {
    note('high-risk без блока human: нужны id, name, keyId, signedAt, signedBy, humanSignoff, evidence');
    return;
  }
  for (const key of ['id', 'name', 'keyId', 'signedAt', 'signedBy', 'humanSignoff', 'evidence']) {
    if (!(key in human)) note('human: нет поля ' + key);
  }
  if (human.id !== record.keyId) note('human.id не совпадает с keyId записи');
  if (human.keyId !== record.keyId) note('human.keyId не совпадает с keyId записи');
  if (!nonEmptyText(human.name)) note('human.name пуст');
  if (!nonEmptyText(human.signedBy)) note('human.signedBy пуст');
  if (!nonEmptyText(record.signedBy)) note('high-risk без signedBy: не назван человек, подписавший запись');
  else if (human.signedBy !== record.signedBy) note('human.signedBy не совпадает с signedBy записи');
  if (nonEmptyText(human.name) && human.name !== record.signedBy) note('human.name не совпадает с signedBy записи');
  if (human.signedAt !== record.acceptedAt) note('human.signedAt не совпадает с acceptedAt');
  if (human.humanSignoff !== true) note('human.humanSignoff должен быть true');
  const evidence = human.evidence;
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    note('human.evidence отсутствует или не объект');
    return;
  }
  for (const key of ['kind', 'algorithm', 'publicKeyFingerprint', 'launchEvidence', 'acceptorNode']) {
    if (!(key in evidence)) note('human.evidence: нет поля ' + key);
  }
  if (evidence.kind !== 'human-key') note('human.evidence.kind: ожидается human-key');
  if (evidence.algorithm !== 'ed25519') note('human.evidence.algorithm: ожидается ed25519');
  if (evidence.launchEvidence !== false) note('human.evidence.launchEvidence: ожидается false');
  if (evidence.publicKeyFingerprint !== record.publicKeyFingerprint) {
    note('human.evidence.publicKeyFingerprint не совпадает с publicKeyFingerprint записи');
  }
  if (!(evidence.acceptorNode === null || typeof evidence.acceptorNode === 'string')) {
    note('human.evidence.acceptorNode: ожидается строка или null');
  }
}

/* Объявленный узел сверяется с evidence: human-путь не подменяет acceptorNode. */
function checkHumanAcceptorNode(record, contractMeta) {
  const evidence = record && record.human && record.human.evidence;
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return;
  const declared = contractMeta && typeof contractMeta.acceptorNode === 'string'
    ? contractMeta.acceptorNode.trim()
    : '';
  const expected = declared === '' ? null : declared;
  if (evidence.acceptorNode !== expected) {
    note('human.evidence.acceptorNode=' + JSON.stringify(evidence.acceptorNode)
      + ', а контракт объявляет ' + JSON.stringify(expected));
  }
}

/*
 * 0279: есть ли в записи хоть какой-то след ревью. У старых v4-v6 записей
 * бывает reviewBinding с bound:false и пустыми полями — это не ревью. Если же
 * появился review, reviewReceipt, bound:true или непустой след привязки,
 * запись проверяется по строгой политике 0277.
 */
function hasReviewEvidence(record) {
  if (record.review !== undefined && record.review !== null) return true;
  if (record.reviewReceipt !== undefined && record.reviewReceipt !== null) return true;
  const binding = record.reviewBinding;
  if (binding === undefined || binding === null) return false;
  if (typeof binding !== 'object' || Array.isArray(binding)) return true;
  if (binding.bound !== undefined && binding.bound !== null && binding.bound !== false) return true;
  if (binding.allowedBy !== undefined && binding.allowedBy !== null && binding.allowedBy !== '') return true;
  return typeof binding.note === 'string' && binding.note.trim() !== '';
}

/*
 * 2.8.29 (0276, WF-P0-01): high-risk принимается только с независимым ревью.
 * Запись обязана нести review, привязку к контракту и квитанцию; одного
 * human-ключа недостаточно. С 0279 legacy-записи без маркера поколения и без
 * review-следов не проверяются здесь: их отбор и WARN — в run().
 */
function checkHighRiskReview(record) {
  const review = record.review;
  if (!review || typeof review !== 'object' || Array.isArray(review)) {
    note('high-risk без review: независимое ревью обязательно');
  } else {
    const reviewCheck = validateReview(review);
    for (const error of reviewCheck.errors) note('high-risk review: ' + error);
    if (reviewCheck.releaseReady !== true) note('high-risk review не принят: decision=accepted без неразрешённых blocking');
    if (record.releaseReady !== true) note('high-risk с review обязан иметь releaseReady=true');
  }
  const binding = record.reviewBinding;
  if (!binding || typeof binding !== 'object' || binding.bound !== true) {
    note('high-risk: review не привязан к контракту (reviewBinding.bound=true обязателен)');
  } else {
    if (binding.contractCommit && record.contractCommit && String(binding.contractCommit) !== String(record.contractCommit)) {
      note('high-risk: reviewBinding.contractCommit не совпадает с contractCommit');
    }
    if (binding.taskFileSha256 && record.taskFileSha256 && String(binding.taskFileSha256) !== String(record.taskFileSha256)) {
      note('high-risk: reviewBinding.taskFileSha256 не совпадает с taskFileSha256');
    }
  }
  const receipt = record.reviewReceipt;
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    note('high-risk без квитанции review.receipt.json');
  } else {
    if (!nonEmptyText(String(receipt.reviewer || ''))) note('high-risk: reviewReceipt.reviewer пуст');
    if (String(receipt.decision || '') !== 'accept' && String(receipt.decision || '') !== 'accepted') {
      note('high-risk: reviewReceipt.decision должен быть accept');
    }
  }
}

function run() {
  const file = path.resolve(String(argv.file || argv._[0] || ''));
  if (!fs.existsSync(file)) throw new Error('нет файла ' + file);
  const repo = path.resolve(String(argv.repo || '.'));
  const config = loadConfig(repo);
  const keysFile = path.resolve(String(argv.keys || config.keysFile));
  if (!fs.existsSync(keysFile)) throw new Error('нет acceptors.json: ' + keysFile);

  const record = readJsonFile(file);
  const acceptors = loadAcceptors(keysFile);

  /*
   * 2.3.1: записи 1–3 — история. Их подпись современным ключом не проверяется
   * (HMAC-эпоха), поэтому «недоверенная» и «легаси» — разные вещи. Ворота
   * закрывают глаза на легаси и говорят об этом вслух, а не валят CI.
   */
  if (Number(record.version) < 4) {
    console.log('check-acceptance: запись legacy (v' + record.version + ') — машинно не проверяется, это история');
    process.exit(0);
  }
  if (![4, 5, 6].includes(record.version)) note('версия записи ' + record.version + ', нужна 4, 5 или 6');
  if (record.version >= 5 && !record.decisions) note('запись версии ' + record.version + ' без блока decisions');
  /*
   * 2.3.2: эффект проверяется и в CI. Флаг effectsRequired выставляет accept;
   * у записей, принятых до 2.3.1, его нет — они не ломаются.
   */
  if (record.effectsRequired === true) {
    const effectIssues = [];
    if (!Array.isArray(record.effects) || record.effects.length === 0) {
      effectIssues.push('эффект: решение влияет на пользователя, но effects в записи пуст');
    } else {
      for (const effect of record.effects) {
        if (!effect || typeof effect !== 'object'
          || typeof effect.observable !== 'string' || effect.observable.trim() === ''
          || typeof effect.threshold !== 'string' || effect.threshold.trim() === ''
          || typeof effect.measuredBy !== 'string' || effect.measuredBy.trim() === '') {
          effectIssues.push('эффект: неполный элемент effects (нужны observable, threshold, measuredBy)');
          break;
        }
      }
    }
    /*
     * 2.4.0 (Q9): строгость — политика репозитория, а не безусловный отказ.
     * Иначе запись, подписанная при policy.decisions=warn, валила CI этим же
     * пакетом — ровно тот класс расхождения канона и кода, что чинили в 2.3.2.
     */
    const effectApplied = applyLevel(policyOf(config).decisions, effectIssues);
    errors.push(...effectApplied.errors);
    warnings.push(...effectApplied.warnings);
  }
  if (record.status !== 'accepted') note('статус записи: ' + record.status);
  /*
   * 0135 (2.6.109): снимок рабочего дерева — часть записи с 2.6.109. Отсутствие
   * блока не ошибка и не note: записи до 2.6.109 — история. Непустой extras
   * значит, что приёмка прошла с обходом --allow-extras: правки вне кандидата
   * были, и это видно в записи, а не только в выводе.
   */
  if (record.worktree) {
    const extras = Array.isArray(record.worktree.extras) ? record.worktree.extras : [];
    if (extras.length > 0) {
      /*
       * 0145 (2.6.111): непустой extras при записанном обходе --allow-extras и
       * причине в notes — объяснённое состояние, а не дефект записи: обход по
       * решению 0135 (D2) существует ровно для случаев, когда правки вне
       * кандидата неизбежны. Без обхода или без причины — прежний отказ.
       */
      const bypassed = record.bypasses && record.bypasses.allowExtras === true;
      const reason = String(record.notes || '').trim();
      if (bypassed && reason !== '') {
        warnings.push('в рабочем дереве были правки вне кандидата, объяснённые обходом allow-extras: ' + extras.join(', ') + ' (' + reason + ')');
      } else {
        note('в рабочем дереве были правки вне кандидата: ' + extras.join(', '));
      }
    }
  }

  /*
   * 0094 (WC-48): legacy-запись без подписи. Формат с keyId/signature/acceptorRun
   * появился позже, и такие записи — история: они не «недоверенные», а
   * неподписанные. Раньше они давали до семи ERROR и валили партию проверок;
   * теперь — один WARN с честной формулировкой, аудит остаётся неполным, но CI
   * не спорит с историей. Проверяется признак, а не номер версии.
   */
  const signed = Boolean(record.keyId) || Boolean(record.signature);
  if (!signed) {
    warnings.push('legacy-запись v' + record.version + ' без подписи (нет keyId/signature): аудит неполон,'
      + ' проверка ключа и подписи пропущена');
  }
  /* 0162: ключ выбирается по времени подписи — при ротации у keyId несколько эпох. */
  const picked = signed ? selectAcceptorEntry(acceptors, record.keyId, record.acceptedAt || record.at) : null;
  const entry = picked ? picked.entry : null;
  if (!signed) {
    /* Ключ и подпись не проверяются: поля отсутствуют по формату, а не по ошибке. */
  } else if (!entry) {
    note('ключ ' + record.keyId + ' не закреплён в acceptors.json');
  } else {
    if (entry.revokedAt && record.acceptedAt && new Date(record.acceptedAt) > new Date(entry.revokedAt)) {
      note('ключ ' + entry.keyId + ' отозван до приёмки');
    }
    if (entry.kind === 'human' && record.actor && record.actor.kind !== 'human') {
      note('ключ ' + entry.keyId + ' человеческий, а actor.kind=' + record.actor.kind);
    }
    if (entry.kind === 'agent' && record.actor && record.actor.kind === 'human') {
      note('для human-актора нужен ключ human-*, а записан ' + entry.keyId);
    }
    if (record.actor && record.actor.keyId !== record.keyId) {
      note('actor.keyId не совпадает с keyId записи');
    }
    if (picked.legacy === true) {
      warnings.push('историческая подпись ключом ' + entry.keyId + ' (эпоха ' + (entry.fingerprint || '?') + '): приватная часть утеряна, подпись не проверяется');
    } else if (!verifyRecord(record, entry.publicKeyPem)) {
      note('подпись Ed25519 не совпадает');
    }
    if (publicKeyFingerprint(entry.publicKeyPem) !== record.publicKeyFingerprint) {
      note('publicKeyFingerprint не совпадает с закреплённым ключом');
    }
  }

  /*
   * 0097 (WC-32): журнал ворот обязан нести строку accept. Она пишется после
   * сборки кандидата, и git reset --hard выбрасывает её, если gates.jsonl не
   * добавлен в metadata-коммит. Отсутствие строки — предупреждение: запись
   * приёмки цела, но аудит журнала неполон.
   */
  try {
    const taskDirArg = argv.task ? path.resolve(String(argv.task)) : path.dirname(file);
    const gateFile = path.join(taskDirArg, 'gates.jsonl');
    if (fs.existsSync(gateFile)) {
      const hasAccept = fs.readFileSync(gateFile, 'utf8').split('\n').some((line) => {
        if (!line.trim()) return false;
        try {
          const row = JSON.parse(line);
          return row && row.kind === 'accept' && String(row.task) === String(record.task);
        } catch {
          return false;
        }
      });
      if (!hasAccept) {
        warnings.push('в gates.jsonl нет строки accept для ' + record.task
          + ': строка пишется до кандидата и должна быть в нём; если её нет — приёмка не доказана');
      }
    }
  } catch {
    /* журнал — необязательный артефакт */
  }

  const issuedBy = record.issuedBy || {};
  const actor = record.actor || {};
  const risk = record.risk;
  /*
   * 0279: legacy high-risk — только запись без маркера поколения и без
   * review-следов. Новая запись всегда несёт маркер; legacy с review
   * проверяется строго, чтобы испорченное ревью не проходило.
   */
  const legacyHighRisk = risk === 'high'
    && acceptanceGeneration(record) === null
    && !hasReviewEvidence(record);

  if (!actor.session && actor.kind !== 'human' && risk !== 'low') note('actor.session пуст: актор не аттестован');
  if (actor.attestedBy === 'declared' && risk !== 'low') note('attestedBy=declared допустим только для low');
  if (issuedBy.session && actor.session && issuedBy.session === actor.session) {
    note('actor.session совпадает с issuedBy.session: самоприёмка');
  }
  if (!issuedBy.session && (risk === 'medium' || risk === 'high')) {
    note('в записи нет issuedBy.session: постановщик не зафиксирован');
  }

  const independence = record.independence || {};
  if (independence.level === 'same-session') note('уровень независимости same-session недействителен');
  const required = requiredLevel(risk);
  if (LEVEL_RANK[independence.level] < LEVEL_RANK[required]) {
    note('independence.level=' + independence.level + ' ниже ' + required + ' для risk=' + risk);
  }
  if ((risk === 'medium' || risk === 'high') && independence.separateSession !== true) {
    note('independence.separateSession должен быть true для medium/high');
  }
  /*
   * 2.6.0: вид источника актора сверяется с уровнем. harness и runner — это
   * separate-session, ci и manual — только declared. Иначе запись утверждает
   * независимость, которой у источника нет (поле выставил кто угодно).
   * Записи без actor.sourceKind (до 2.6.0) проверяются как раньше.
   */
  if (actor.sourceKind !== undefined && actor.sourceKind !== null) {
    const sourceKind = String(actor.sourceKind);
    const levelForSource = sourceKind === 'harness' || sourceKind === 'runner'
      ? 'separate-session'
      : sourceKind === 'ci' || sourceKind === 'manual' ? 'declared' : null;
    if (levelForSource === null) {
      note('источник актора ' + sourceKind + ': неизвестный вид — допустимы harness, runner, ci, manual');
    } else if (independence.level !== levelForSource) {
      note('источник актора ' + sourceKind + ' не соответствует уровню ' + independence.level);
    }
  }

  if (risk === 'high') {
    if (record.humanSignoff !== true) note('high-risk без humanSignoff=true');
    if (record.securityReview !== true) note('high-risk без securityReview=true');
    if (actor.kind !== 'human') note('high-risk принимает только человек');
    if (!/^human-/.test(String(record.keyId))) note('high-risk требует ключ human-*');
    /*
     * 0273: high-risk human-путь обязан явно назвать подписанта блоком human;
     * запись без него не доказательство человеческой приёмки.
     */
    checkHumanSignoff(record);
    if (legacyHighRisk) {
      warnings.push('grandfathering: legacy high-risk-запись без review (нет acceptance-generation и review-следов) — требования review не применялись');
    } else {
      checkHighRiskReview(record);
    }
    const active = Object.entries(record.bypasses || {}).filter(([, value]) => value === true);
    if (active.length) note('high-risk с активным обходом: ' + active.map(([key]) => key).join(', '));
  }

  const runInfo = record.acceptorRun || {};
  if (risk !== 'low' && signed) {
    if (runInfo.fresh !== true) note('для medium/high нужен свежий прогон приёмщика (acceptorRun.fresh=true)');
    if (!runInfo.nonce) note('нет nonce свежего прогона');
  } else if (risk !== 'low' && !signed) {
    warnings.push('legacy-запись без acceptorRun: свежесть прогона приёмщика не подтверждена (история)');
  }
  if (runInfo.verifySha256 && !/^[0-9a-f]{64}$/.test(runInfo.verifySha256)) note('verifySha256 некорректен');

  if (record.red) {
    if (record.red.contractCommit !== record.contractCommit) note('red.contractCommit не совпадает с contractCommit');
    /*
     * I-32 (2.3.0): красный прогон обязан относиться к этому контракту. Раньше
     * проверялся только red.contractCommit, поэтому переиспользованный красный
     * от перевыпуска проходил. Для записей 4 и 5 правило не применяем — история.
     */
    if (record.version >= 6 && record.red.baseSha !== record.contractCommit) {
      note('red.baseSha не совпадает с contractCommit: красный прогон не для этого контракта');
    }
    if (record.red.criteriaJsonSha256 !== record.criteriaJsonSha256) note('red.criteriaJsonSha256 не совпадает с записью');
    if (!record.red.redExpectation || record.red.redExpectation.ok !== true) note('красный не совпал с redExpect');
  } else if (risk !== 'low') {
    note('для medium/high запись должна содержать блок red');
  }

  if (record.review) {
    const reviewCheck = validateReview(record.review);
    for (const error of reviewCheck.errors) note('review: ' + error);
    if (record.releaseReady !== reviewCheck.releaseReady) note('releaseReady не совпадает с разбором замечаний');
  } else if (record.releaseReady === false && !(record.decisions && Array.isArray(record.decisions.assumed) && record.decisions.assumed.length > 0)) {
    note('releaseReady=false без review и без assumed-решений');
  }

  /*
   * 0170: локальная приёмка (vcs: none) — коммита нет по решению контракта. Доказательство:
   * digest рабочего дерева и подпись приёмщика; поля кандидата/дерева обязаны быть пустыми.
   */
  if (record.vcs === 'none') {
    if (typeof record.worktreeDigest !== 'string' || record.worktreeDigest.trim() === '') {
      note('vcs=none: нет worktreeDigest — локальному кандидату нечего проверять');
    } else if (record.candidateCommit || record.tree) {
      note('vcs=none: запись ссылается на коммит/дерево, которых в локальном режиме быть не может');
    } else {
      warnings.push('локальная приёмка (vcs: none): коммита нет, кандидат — digest дерева ' + String(record.worktreeDigest).slice(0, 16));
    }
    return record;
  }
  const candidate = record.candidateCommit;
  if (!candidate) {
    note('нет candidateCommit');
    return record;
  }
  const type = gitTry(repo, ['cat-file', '-t', candidate]);
  if (!type || type.trim() !== 'commit') {
    note('кандидатный коммит не найден: ' + candidate);
    return record;
  }
  const tree = git(repo, ['rev-parse', candidate + '^{tree}']).trim();
  if (tree !== record.tree) note('tree в записи не совпадает с коммитом');

  const taskRel = argv.task
    ? String(argv.task).split('\\').join('/').replace(/\/+$/, '')
    : path.relative(repo, path.dirname(file)).split(path.sep).join('/');
  const acceptanceRel = taskRel + '/acceptance.json';

  const commitFiles = git(repo, ['ls-tree', '-r', '--name-only', candidate]).split('\n').filter(Boolean);
  if (commitFiles.includes(acceptanceRel)) note('acceptance.json входит в кандидатный коммит');

  const taskFile = fileAt(repo, candidate, taskRel + '/task.md');
  if (!taskFile) note('в кандидате нет ' + taskRel + '/task.md');
  else if (sha256Text(canonicalize(taskFile.toString('utf8'))) !== record.taskFileSha256) note('taskFileSha256 не совпадает с кандидатом');

  const criteriaFile = fileAt(repo, candidate, taskRel + '/criteria.json');
  if (!criteriaFile) note('в кандидате нет ' + taskRel + '/criteria.json');
  else if (sha256Text(canonicalize(criteriaFile.toString('utf8'))) !== record.criteriaJsonSha256) note('criteriaJsonSha256 не совпадает с кандидатом');

  /*
   * 2.8.29 (0276): для high-risk объявленный в контракте ревьюер обязателен и
   * не совпадает с executor/acceptor; квитанция должна называть того же
   * ревьюера. Иначе «независимое» ревью не доказано.
   */
  if (record.risk === 'high' && taskFile && !legacyHighRisk) {
    const metaMatch = taskFile.toString('utf8').match(/<!--\s*TASK-META\s*([\s\S]*?)-->/);
    let meta = null;
    if (metaMatch) {
      try { meta = JSON.parse(metaMatch[1].trim()); } catch { meta = null; }
    }
    if (!meta) {
      note('high-risk: TASK-META контракта не читается — ревьюер не проверен');
    } else {
      const declared = normalizeReviewer(meta.reviewer || meta.reviewerNode || '');
      if (declared === '') {
        note('high-risk: TASK-META не объявляет независимого reviewer/reviewerNode');
      } else {
        if (declared === normalizeReviewer(meta.executor || '')) {
          note('high-risk: reviewer совпадает с executor (' + declared + ')');
        }
        if (declared === normalizeReviewer(meta.acceptor || '')) {
          note('high-risk: reviewer совпадает с acceptor (' + declared + ')');
        }
        const receipt = record.reviewReceipt;
        if (receipt && typeof receipt === 'object' && normalizeReviewer(receipt.reviewer || '') !== declared) {
          note('high-risk: reviewReceipt.reviewer не совпадает с объявленным ' + declared);
        }
      }
    }
  }

  /*
   * 0273: acceptorNode в human.evidence — объявление контракта, а не
   * подставленный actor.node. Если контракт узла не объявляет, поле null.
   */
  if (record.human) {
    let humanMeta = null;
    const humanMetaMatch = taskFile ? taskFile.toString('utf8').match(/<!--\s*TASK-META\s*([\s\S]*?)-->/) : null;
    if (humanMetaMatch) {
      try { humanMeta = JSON.parse(humanMetaMatch[1].trim()); } catch { humanMeta = null; }
    }
    checkHumanAcceptorNode(record, humanMeta);
  }

  /*
   * 0068 (WC-43): привязка роли к узлу. Вердикт attributionGap печатается
   * всегда; error валит проверку, когда контракт объявил узел или отклонение
   * (acceptorNode/deviation в TASK-META). Для контрактов старше правила
   * отсутствие узла остаётся предупреждением: подписанные записи 0063-0067 не
   * переписываются, их фиксирует docs/DEVIATIONS.md, а не отказ CI.
   */
  const gap = attributionGap(record);
  if (gap) {
    let contractAttribution = false;
    if (taskFile) {
      const metaMatch = taskFile.toString('utf8').match(/<!--\s*TASK-META\s*([\s\S]*?)-->/);
      if (metaMatch) {
        try {
          const contractMeta = JSON.parse(metaMatch[1].trim());
          contractAttribution = (typeof contractMeta.acceptorNode === 'string' && contractMeta.acceptorNode.trim() !== '')
            || (typeof contractMeta.deviation === 'string' && contractMeta.deviation.trim() !== '');
        } catch { /* нечитаемый TASK-META уже отмечен отдельной проверкой */ }
      }
    }
    /*
     * 0095 (WC-53): строгость по версии инструмента. Если контракт заморожен
     * движком 2.6.29+, он знал правило «узел или deviation» — запись без узла
     * это ошибка, а не «старше правила». Записи, сделанные до 2.6.29, остаются
     * предупреждением: их фиксирует docs/DEVIATIONS.md.
     */
    let lockTool = '';
    {
      /* taskRel может быть абсолютным (--task <dir>): тогда замок лежит рядом с ним. */
      const lockPath = path.isAbsolute(taskRel) ? path.join(taskRel, 'criteria.lock') : path.join(repo, taskRel, 'criteria.lock');
      let lockBuf = fileAt(repo, candidate, taskRel + '/criteria.lock');
      if (!lockBuf) {
        try { lockBuf = fs.readFileSync(lockPath); } catch { lockBuf = null; }
      }
      if (lockBuf) {
        try { lockTool = String(JSON.parse(lockBuf.toString('utf8')).tool || ''); } catch { /* замок нечитаем — отдельная проверка */ }
      }
    }
    const strictByTool = lockTool !== '' && toolVersionAtLeast(lockTool, [2, 6, 29]) && Number(record.version) >= 6;
    if (gap.level === 'error' && (contractAttribution || strictByTool)) {
      note(gap.message + (contractAttribution ? '' : ' (движок ' + lockTool + ' знал правило: узел или deviation обязательны)'));
    }
    else {
      warnings.push(gap.message
        + (gap.level === 'error' ? ' (контракт не объявляет acceptorNode/deviation — запись старше правила, см. docs/DEVIATIONS.md)' : ''));
    }
  }

  /*
   * Решения (2.1.0): запись обязана совпадать с контрактом. Digest и список
   * assumed пересчитываются из task.md/criteria.json кандидата, а не берутся
   * на веру: иначе assumed можно «потерять» и выпустить непроверенную семантику.
   */
  if (record.decisions) {
    const metaMatch = taskFile ? taskFile.toString('utf8').match(/<!--\s*TASK-META\s*([\s\S]*?)-->/) : null;
    let meta = null;
    if (metaMatch) {
      try { meta = JSON.parse(metaMatch[1].trim()); } catch { meta = null; }
    }
    if (!meta) {
      note('не удалось прочитать TASK-META из кандидата: decisions не сверить');
    } else {
      let criteriaList = [];
      if (criteriaFile) {
        try {
          const parsed = JSON.parse(criteriaFile.toString('utf8'));
          criteriaList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.criteria) ? parsed.criteria : []);
        } catch { criteriaList = []; }
      }
      const expected = summarizeDecisions(meta.decisions, criteriaList);
      if (record.decisions.count !== expected.count) note('decisions.count=' + record.decisions.count + ', в контракте ' + expected.count);
      if (record.decisions.digest !== expected.digest) note('decisions.digest не совпадает с контрактом');
      const recorded = Array.isArray(record.decisions.assumed) ? [...record.decisions.assumed].map(String).sort() : [];
      const derived = [...expected.assumed].map(String).sort();
      if (JSON.stringify(recorded) !== JSON.stringify(derived)) {
        note('decisions.assumed не совпадает с контрактом: запись [' + recorded.join(', ') + '], контракт [' + derived.join(', ') + ']');
      }
      if (expected.unproven.length) note('решение о пользовательском контракте без доказательства: ' + expected.unproven.join(', '));
      if (expected.assumed.length > 0 && record.releaseReady !== false) note('есть assumed-решения, а releaseReady не false');
      if (record.risk === 'high' && expected.assumed.length > 0) note('high-risk с assumed-решениями');

      /*
       * 2.4.0 (I-34, Q6): согласованность решения и эффекта пересчитывается по
       * контракту кандидата, а не берётся из записи на веру. Запись без блока —
       * legacy до 2.4.0: не валим, только отмечаем в предупреждениях.
       */
      const effectCheck = evaluateEffects(meta, { criteria: criteriaList });
      if (record.effectConsistency) {
        const consistency = record.effectConsistency;
        const expectedOk = effectCheck.consistencyIssues.length === 0;
        if (consistency.ok === true !== expectedOk) {
          note('effectConsistency.ok=' + consistency.ok + ', в контракте ' + expectedOk);
        }
        const normalizeLinks = (list) => (Array.isArray(list) ? list : [])
          .map((link) => [
            link && link.decision, link && link.criterion, link && link.carrier, link && link.measuredBy,
          ].map(String).join('|'))
          .sort();
        const recordedLinks = normalizeLinks(consistency.links);
        const expectedLinks = normalizeLinks(effectCheck.links);
        if (JSON.stringify(recordedLinks) !== JSON.stringify(expectedLinks)) {
          note('effectConsistency.links не совпадают с контрактом: запись [' + recordedLinks.join(', ') + '], контракт [' + expectedLinks.join(', ') + ']');
        }
        const consistencyApplied = applyLevel(policyOf(config).decisions, effectCheck.consistencyIssues);
        errors.push(...consistencyApplied.errors);
        warnings.push(...consistencyApplied.warnings);
      } else if (record.effectsRequired === true) {
        warnings.push('effectConsistency: запись до 2.4.0 — согласованность не проверялась');
      }
    }
  }

  /*
   * Атака спецификации (2.2.0): digest по файлу кандидата, неразрешённых blocking
   * быть не должно, критик — не постановщик. Строгость семейства — по политике.
   */
  if (record.attack) {
    if (record.attack.attestation !== 'declared') note('attack.attestation: ожидается declared');
    checkEvidenceFile({
      repo,
      candidate,
      taskRel,
      name: 'attack.json',
      expected: record.attack.sha256,
      missingMessage: 'запись ссылается на attack.json, но его нет в кандидате',
      candidateMismatchMessage: 'attack.sha256 не совпадает с файлом в кандидате',
      localMismatchMessage: 'attack.sha256 не совпадает с локальным attack.json (файл игнорируется git)',
      fallbackWarning: 'attack.json отсутствует в кандидате, но игнорируется git: использован локальный файл, attack.sha256 сверен',
    });
    const findings = record.attack.findings || {};
    if (findings.unresolved !== 0) note('attack: есть blocking-находки без решения (' + findings.unresolved + ')');
    if (record.attack.session && issuedBy.session && record.attack.session === issuedBy.session) note('критик из сессии постановщика');
    if (record.attack.level === 'same-family' && policyOf(config).roles.modelFamily === 'fail') {
      note('критик того же семейства, что постановщик (policy.roles.modelFamily=fail)');
    }
  } else if (record.version >= 6 && policyOf(config).attack === 'fail' && risk !== 'low') {
    note('policy.attack=fail, а запись без блока attack');
  }

  const expectedModelLevel = issuedBy.model && actor.model ? modelLevel(config, issuedBy.model, actor.model) : 'unknown';
  if (record.independence && record.independence.modelLevel !== undefined && record.independence.modelLevel !== expectedModelLevel) {
    note('independence.modelLevel=' + record.independence.modelLevel + ', по моделям ' + expectedModelLevel);
  }
  if (record.actor && record.actor.family !== undefined && record.actor.family !== familyOf(config, record.actor.model)) {
    note('actor.family не совпадает с реестром моделей');
  }
  if (expectedModelLevel === 'same-family' && policyOf(config).roles.modelFamily === 'fail') {
    note('приёмщик того же семейства, что постановщик (policy.roles.modelFamily=fail)');
  }

  if (runInfo.verifySha256) {
    checkEvidenceFile({
      repo,
      candidate,
      taskRel,
      name: 'verify.json',
      expected: runInfo.verifySha256,
      missingMessage: 'запись ссылается на verify.json, но его нет в кандидате',
      candidateMismatchMessage: 'verifySha256 не совпадает с файлом в кандидате',
      localMismatchMessage: 'verifySha256 не совпадает с локальным verify.json (файл игнорируется git)',
      fallbackWarning: 'verify.json отсутствует в кандидате, но игнорируется git: использован локальный файл, verifySha256 сверен',
    });
  }
  if (runInfo.verifyLogSha256) {
    checkEvidenceFile({
      repo,
      candidate,
      taskRel,
      name: 'verify.log',
      expected: runInfo.verifyLogSha256,
      missingMessage: 'запись ссылается на verify.log, но его нет в кандидате',
      candidateMismatchMessage: 'verifyLogSha256 не совпадает с файлом',
      localMismatchMessage: 'verifyLogSha256 не совпадает с локальным verify.log (файл игнорируется git)',
      fallbackWarning: 'verify.log отсутствует в кандидате, но игнорируется git: использован локальный файл, verifyLogSha256 сверен',
    });
  }

  if (argv.metadata) {
    /*
     * 0011 (F-2): сверять нужно metadata-коммит — первый коммит, который
     * добавляет acceptance.json поверх кандидата, — а не HEAD: после приёмки
     * HEAD уходит обычными коммитами, и «--metadata HEAD» даёт ложный отказ.
     * В сообщении — ожидаемый кандидат и фактический родитель переданного
     * коммита, иначе непонятно, что именно не совпало.
     */
    const metadata = String(argv.metadata);
    const parent = gitTry(repo, ['rev-parse', metadata + '^']);
    const parentSha = parent ? parent.trim() : null;
    if (parentSha !== candidate) {
      note('переданный metadata-коммит ' + metadata + ' не является потомком кандидата: его родитель '
        + (parentSha || '—') + ', ожидался кандидат ' + candidate
        + '. Сверяйте по metadata-коммиту — первому коммиту, который добавляет ' + acceptanceRel
        + ' после кандидата, — а не по HEAD');
    } else {
      const changed = git(repo, ['diff', '--name-only', candidate, metadata]).split('\n').filter(Boolean);
      if (changed.length !== 1 || changed[0] !== acceptanceRel) {
        note('metadata-коммит меняет не только acceptance.json: ' + changed.join(', '));
      }
    }
  } else {
    warnings.push('metadata-коммит не проверялся (--metadata не передан)');
  }

  return record;
}

try {
  const record = run();
  const result = {
    ok: errors.length === 0,
    task: record.task,
    risk: record.risk,
    keyId: record.keyId,
    actorSession: record.actor ? record.actor.session : null,
    level: record.independence ? record.independence.level : null,
    errors,
    warnings,
  };
  if (argv.json) console.log(JSON.stringify(result, null, 2));
  else {
    /*
     * 0135 (2.6.109): блок worktree печатается, даже если запись получила
     * ошибку (extras — note): снимок дерева нужен читателю именно тогда, когда
     * что-то не так. Нет блока — историческая запись, строк нет.
     */
    if (record.worktree) {
      const wt = record.worktree;
      const headBefore = wt.headBefore || '—';
      const head = wt.head || '—';
      const tracked = Number.isInteger(wt.trackedChanges) ? String(wt.trackedChanges) : '—';
      const stashes = Array.isArray(wt.stashes) ? wt.stashes : [];
      const extras = Array.isArray(wt.extras) ? wt.extras : [];
      console.log('  worktree headBefore ' + headBefore + ' → head ' + head);
      console.log('  worktree trackedChanges ' + tracked);
      console.log('  worktree stashes ' + (stashes.length > 0 ? stashes.join('; ') : 'нет'));
      console.log('  worktree extras ' + (extras.length > 0 ? extras.join(', ') : 'нет'));
    }
    if (errors.length === 0) {
      console.log('check-acceptance: запись корректна');
      console.log('  task    ' + record.task + ' (risk=' + record.risk + ')');
      console.log('  actor   ' + (record.actor ? record.actor.kind + ' / ' + record.actor.session : 'нет'));
      console.log('  level   ' + (record.independence ? record.independence.level : 'нет'));
      console.log('  key     ' + record.keyId);
      for (const warning of warnings) console.log('  WARN ' + warning);
    } else {
      for (const error of errors) console.error('check-acceptance: ERROR ' + error);
      for (const warning of warnings) console.error('  WARN ' + warning);
    }
  }
  process.exit(errors.length === 0 ? 0 : 1);
} catch (err) {
  console.error('check-acceptance: ' + err.message);
  process.exit(1);
}
