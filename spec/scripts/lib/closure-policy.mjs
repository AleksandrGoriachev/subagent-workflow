/*
 * 2.8.29 (0276): один источник правил «можно ли закрыть задание без приёмки».
 *
 * closure.json — «принято не будет», а не «выполнено и принято». Поэтому
 * закрывать нельзя:
 *  - risk=high — у него только путь подписанной human-приёмки (0273);
 *  - успешную работу — есть зелёный verify.json/verify.executor.json
 *    (allPassed=true либо failed=0 при executed>0) или принятый review
 *    (review.json.decision=accepted / review.receipt.json.decision=accept);
 *  - задание с неопределённым risk — fail-closed, чтобы пропуск поля не открыл
 *    обход.
 *
 * Брошенные low/medium без этих признаков закрываются штатно. Функции чистые
 * настолько, насколько возможно: task-close читает каталог, task-guard — blobs
 * коммита; правила одни и те же.
 *
 * 2.8.30 (0278, R1 WF-P0-01): признаки успеха ищутся не только в текущем
 * дереве, но и в истории git от контракта до проверяемой ревизии. Удаление
 * зелёного verify или принятого review перед closure не открывает закрытие.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeReviewer } from './review-receipt.mjs';
import { git } from './common.mjs';

export const CLOSURE_FILE = 'closure.json';
export const CLOSURE_VERSION = 1;
export const VERIFY_ARTIFACTS = ['verify.json', 'verify.executor.json'];
export const EVIDENCE_ARTIFACTS = [
  'verify.json', 'verify.executor.json', 'review.json', 'review.receipt.json',
];

/** Зелёный verify: allPassed=true или (если поля нет) failed=0 при executed>0. */
export function verifyPassed(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  if (record.allPassed === true) return true;
  if (record.allPassed === false) return false;
  const executed = Number(record.executed);
  const failed = Number(record.failed);
  return Number.isFinite(executed) && Number.isFinite(failed) && executed > 0 && failed === 0;
}

export function reviewAccepted(record) {
  return Boolean(record && typeof record === 'object' && !Array.isArray(record)
    && String(record.decision || '') === 'accepted');
}

export function reviewReceiptAccepted(record) {
  const decision = String(record && record.decision ? record.decision : '');
  return decision === 'accept' || decision === 'accepted';
}

/**
 * Признаки успешной работы по читателю артефактов. read(name) возвращает
 * разобранный JSON или null; ошибка чтения не должна открывать закрытие.
 */
export function successEvidence({ read } = {}) {
  const list = [];
  const reader = typeof read === 'function' ? read : () => null;
  for (const name of VERIFY_ARTIFACTS) {
    let doc = null;
    try { doc = reader(name); } catch { doc = null; }
    if (verifyPassed(doc)) list.push(name + ': allPassed=true');
  }
  let review = null;
  try { review = reader('review.json'); } catch { review = null; }
  if (reviewAccepted(review)) list.push('review.json: decision=accepted');
  let receipt = null;
  try { receipt = reader('review.receipt.json'); } catch { receipt = null; }
  if (reviewReceiptAccepted(receipt)) list.push('review.receipt.json: decision=accept');
  return list;
}

export function successEvidenceFromDirectory(taskDir) {
  const dir = path.resolve(String(taskDir || '.'));
  const read = (name) => {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, ''));
  };
  return successEvidence({ read });
}

/**
 * 2.8.30 (0278): признаки успеха в дереве конкретной ревизии. Читает только
 * четыре артефакта успеха; ошибка чтения/JSON не считается доказательством.
 */
export function successEvidenceFromCommit(repo, rev, taskRel, gitFn = git) {
  const base = String(taskRel || '').replace(/\\/gu, '/').replace(/\/+$/u, '');
  if (base === '' || !repo || !rev) return [];
  const read = (name) => {
    const result = gitFn(repo, ['show', rev + ':' + base + '/' + name]);
    if (result.exitCode !== 0) return null;
    try { return JSON.parse(String(result.stdout || '').replace(/^\uFEFF/u, '')); } catch { return null; }
  };
  return successEvidence({ read });
}

/**
 * Признаки успеха в истории от контракта до ревизии. Смотрим коммиты, которые
 * трогали четыре артефакта успеха, и проверяем дерево каждого. Так ловится и
 * удаление в том же коммите, что closure, и удаление отдельным коммитом.
 *
 * Возвращает { applicable, evidence[], at, error }. applicable=false — это не
 * git-репозиторий (не ошибка); error применим только к git-репозиторию и
 * означает отказ проверки (вызывающий обязан трактовать fail-closed).
 */
export function historicalSuccessEvidence(repo, rev, taskRel, { gitFn = git, cache = null } = {}) {
  if (!rev || !repo) return { applicable: false, evidence: [], at: null, error: null };
  const probe = gitFn(repo, ['rev-parse', '--is-inside-work-tree']);
  if (probe.exitCode !== 0 || String(probe.stdout || '').trim() !== 'true') {
    return { applicable: false, evidence: [], at: null, error: null };
  }
  const base = String(taskRel || '').replace(/\\/gu, '/').replace(/\/+$/u, '');
  if (base === '') return { applicable: true, evidence: [], at: null, error: 'путь задания не определён' };
  const key = 'history:' + String(rev) + ':' + base;
  if (cache instanceof Map && cache.has(key)) return cache.get(key);
  const files = EVIDENCE_ARTIFACTS.map((name) => base + '/' + name);
  const log = gitFn(repo, ['log', '--format=%H', String(rev), '--', ...files]);
  let result;
  if (log.exitCode !== 0) {
    result = {
      applicable: true,
      evidence: [],
      at: null,
      error: 'git log ' + String(rev).slice(0, 12) + ' завершился с кодом ' + log.exitCode,
    };
  } else {
    result = { applicable: true, evidence: [], at: null, error: null };
    const commits = String(log.stdout || '').split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    for (const sha of commits) {
      const evidence = successEvidenceFromCommit(repo, sha, base, gitFn);
      if (evidence.length > 0) {
        result = { applicable: true, evidence, at: sha, error: null };
        break;
      }
    }
  }
  if (cache instanceof Map) cache.set(key, result);
  return result;
}

/**
 * Причина отказа закрытия или null. high-risk запрещён всегда; неизвестный
 * risk — fail-closed; успешные low/medium — тоже нельзя.
 */
export function closureRefusal({ meta, evidence = [] } = {}) {
  const raw = meta && typeof meta === 'object' ? meta : {};
  const risk = typeof raw.risk === 'string' ? raw.risk.trim() : '';
  if (risk === 'high') {
    return 'risk=high: закрытие без приёмки запрещено — нужна подписанная human-приёмка и независимое ревью (task-accept)';
  }
  if (risk !== 'low' && risk !== 'medium') {
    return 'risk не определён (' + (risk || 'пусто') + '): закрытие без приёмки запрещено (fail-closed)';
  }
  if (Array.isArray(evidence) && evidence.length > 0) {
    return 'признаки успешной работы (' + evidence.join('; ') + '): закрытие без приёмки запрещено';
  }
  return null;
}

/**
 * Для task-guard: почему closure.json закрытого задания нелегитимен. При
 * наличии acceptance.json вопрос закрытия не стоит — возвращаем null.
 */
export function closureInvalidReason({ meta, hasAcceptance = false, evidence = [] } = {}) {
  if (hasAcceptance) return null;
  return closureRefusal({ meta, evidence });
}

/*
 * 2.8.29 (0276): high-risk принимается только с независимым ревью. Эти две
 * проверки вынесены сюда, чтобы task-accept (уже >600 строк) не разрастался
 * новыми правилами; вызывающий код задаёт вопрос и печатает/завершает сам.
 */
export function highRiskReviewPreflight({ meta, reviewArg, allowUnbound } = {}) {
  if (!meta || meta.risk !== 'high') return null;
  const declared = normalizeReviewer(meta.reviewer || meta.reviewerNode || '');
  if (declared === '') return 'risk=high: в TASK-META объявите независимого reviewer/reviewerNode';
  const executorNode = normalizeReviewer(meta.executor || '');
  const acceptorNode = normalizeReviewer(meta.acceptor || '');
  if (declared === executorNode) {
    return 'risk=high: reviewer не может совпадать с executor (' + declared + ')';
  }
  if (declared === acceptorNode) {
    return 'risk=high: reviewer не может совпадать с acceptor (' + declared + ')';
  }
  if (!reviewArg) return 'risk=high: приёмка требует --review <review.json> с decision=accepted';
  if (allowUnbound) {
    return 'risk=high: --allow-unbound-review запрещён — review обязан быть привязан к контракту';
  }
  return null;
}

export function highRiskReviewEvidence({
  meta, review, reviewReceipt, releaseReady, reviewBinding,
} = {}) {
  if (!meta || meta.risk !== 'high') return null;
  if (!review) return 'risk=high: без review.json независимое ревью не доказано';
  if (!reviewReceipt) return 'risk=high: нет квитанции review.receipt.json — ревью не подтверждено';
  if (!releaseReady) {
    return 'risk=high: review не принят (releaseReady=false) — нужен decision=accepted без неразрешённых blocking';
  }
  if (!reviewBinding || reviewBinding.bound !== true) {
    return 'risk=high: review обязан быть привязан к контракту (contractCommit/taskFileSha256)';
  }
  return null;
}

/*
 * 0102 (2.6.94): review привязан к контракту. Правило вынесено сюда вместе с
 * high-risk-ревью, чтобы task-accept не пересекал порог размера ещё сильнее.
 * Возвращает { reviewBinding, problem }: problem — текст отказа для fail().
 */
export function bindReviewToContract({
  review, contractCommit, taskFileSha256, allowUnbound = false, note = null,
} = {}) {
  const reviewBinding = {
    contractCommit,
    taskFileSha256,
    bound: false,
    allowedBy: null,
    note: null,
  };
  if (!review) return { reviewBinding, problem: null };
  const reviewContract = review.contractCommit === undefined || review.contractCommit === null
    ? null
    : String(review.contractCommit);
  const reviewTaskSha = review.taskFileSha256 === undefined || review.taskFileSha256 === null
    ? null
    : String(review.taskFileSha256);
  if (reviewContract === null && reviewTaskSha === null) {
    if (!allowUnbound) {
      return {
        reviewBinding,
        problem: 'review без привязки к контракту: нет review.contractCommit и review.taskFileSha256; перевыпустите review или укажите --allow-unbound-review --note <причина>',
      };
    }
    if (!note) return { reviewBinding, problem: '--allow-unbound-review требует --note с причиной' };
    reviewBinding.allowedBy = 'flag';
    reviewBinding.note = String(note);
    return { reviewBinding, problem: null };
  }
  if (reviewContract !== null && reviewContract !== contractCommit) {
    return {
      reviewBinding,
      problem: 'review.contractCommit ' + reviewContract + ' не совпадает с контрактом ' + contractCommit + ': review выпущен на другую редакцию',
    };
  }
  if (reviewTaskSha !== null && reviewTaskSha !== taskFileSha256) {
    return {
      reviewBinding,
      problem: 'review.taskFileSha256 не совпадает с task.md контракта: review выпущен на другую редакцию task.md',
    };
  }
  reviewBinding.bound = true;
  return { reviewBinding, problem: null };
}
