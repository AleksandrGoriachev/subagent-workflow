#!/usr/bin/env node
/*
 * task-guard — коммит и пуш без задания отклоняются (2.5.0).
 *
 * Проверка стоит на границе истории: изменение, которое не покрыто активным
 * заданием, не должно попасть ни в коммит, ни в push. Покрытие (решение D3):
 *
 *   1. путь входит в allowedPaths задания, активного В ТОМ ЖЕ ДЕРЕВЕ, где лежит
 *      изменение: у задания есть criteria.lock и нет acceptance.json;
 *   2. путь лежит в каталоге задания docs/tasks/<id>/** — целиком, пока задание
 *      не закрыто, и только его артефакты (acceptance.json, отчёты, verify/red,
 *      criteria.lock, attack.json) после закрытия: запись о приёмке — тоже
 *      коммит, и порядок «приёмка → коммит → пуш» не должен блокироваться;
 *   3. путь входит в guard.allow;
 *   4. в сообщении коммита есть метка обхода guard.bypassMarker — осознанный
 *      разовый обход; он остаётся в аудите (--audit).
 *
 * 0139/2.6.110: контрактный коммит НОВОГО задания (task.md и criteria.json
 * впервые появляются вместе в коммите/индексе, criteria.lock ещё нет, task.md
 * нет в дереве HEAD или предыдущего коммита) покрывает пути из protectedPaths
 * этого контракта — иначе проверки в checks/** нельзя закоммитить вместе с
 * контрактом. Правило узкое: allowedPaths и произвольные пути оно не покрывает,
 * а после появления замка не действует.
 *
 * Режимы:
 *   --staged [--message <text>]   проверка индекса (exit 1 + пути, если не покрыто)
 *   --range <from..to>            проверка каждого коммита диапазона
 *   --audit [--range <from..to>]  отчёт: метки обхода и нарушения; всегда exit 0
 *
 * Почему --range оценивает каждый коммит отдельно. Смотреть на текущее рабочее
 * дерево нельзя: после приёмки acceptance.json закрывает задание, и штатный
 * коммит, сделанный при открытом задании, при пуше выглядел бы «вне задания»
 * (дефект P1 задания 0004). Поэтому покрытие берётся из дерева самого коммита
 * (git ls-tree/cat-file на его ревизии), а метка обхода — из его сообщения:
 * у push нет --message, сообщения читаются из диапазона (дефект P2).
 *
 * Настройки — docs/subagent-workflow/workflow.config.json, блок guard:
 *   { "enabled": true, "mode": "fail", "allow": [], "bypassMarker": "workflow-bypass" }
 * Настройки читаются из рабочего дерева (это действующая политика сейчас), а
 * состояние заданий — из коммита (это факт истории).
 *
 * Инвариант 2.6.87 (заменяет 2.5.0): обязательность активного задания для --staged
 * НЕ зависит от guard.enabled. Флаг управляет только аудитом и проверкой диапазона:
 * при enabled !== true --audit и --range не блокируют, а --staged по-прежнему
 * требует задание (exit 1, если путь не покрыт). Метка обхода действует и при
 * выключенном флаге, но защищённые пути не прикрывает. Причина замены: выключенный
 * флаг превращал commit-гейт в пустой — коммит любых путей без задания.
 *
 * Пределы честные: git commit --no-verify и git push --no-verify пропускают
 * хуки целиком, следа в аудите не остаётся. Аудит показывает метки обхода, а
 * не запрещает их.
 */
import fs from 'node:fs';
import path from 'node:path';
import { isMainModule } from './lib/common.mjs';
import { fileURLToPath } from 'node:url';
import {
  exists,
  fail,
  git,
  headCommit,
  loadConfig,
  matchesAny,
  parseArgv,
  parseTaskMeta,
  readText,
  toPosix,
} from './lib/common.mjs';
import {
  closureInvalidReason,
  historicalSuccessEvidence,
  successEvidence,
  successEvidenceFromDirectory,
} from './lib/closure-policy.mjs';

const DEFAULT_BYPASS_MARKER = 'workflow-bypass';

/** Защищённые пути: код и проверки — только контракт и артефакты, без метки. */
/*
 * 0133: presets/ — зона автора плагина. Узел не правит свой пресет: иначе
 * ограничение (guard, пайплайн, запреты) становится тем, что он сам себе разрешил.
 */
export const PROTECTED_ROOTS = ['lib/', 'checks/', 'spec/', 'tools/', 'structure/', 'presets/', 'plugin/lib/', 'plugin/test/'];

/** Нарушение метки обхода: защищённые пути под меткой. Чистая функция — ею же пользуется проверка. */
export function bypassViolation(paths, protectedRoots = PROTECTED_ROOTS) {
  const risky = (Array.isArray(paths) ? paths : []).filter((rel) => {
    const normalized = String(rel).replace(/\\/gu, '/').replace(/^\.\//u, '');
    return protectedRoots.some((root) => normalized.startsWith(root));
  });
  return { ok: risky.length === 0, risky };
}
const GUARD_MODES = ['fail', 'warn', 'off'];
const HERE = fileURLToPath(import.meta.url);

/*
 * Артефакты задания, которые остаются покрытыми и после появления записи о
 * приёмке: metadata-коммит с acceptance.json — часть штатного порядка, а не
 * изменение «вне задания». task.md и criteria.json сюда не входят: контракт
 * закрытого задания молча менять нельзя.
 */
const CLOSED_TASK_ARTIFACTS = new Set([
  'acceptance.json', 'report.md', 'report.json',
  'verify.json', 'verify.log', 'red.json', 'red.log',
  'verify.executor.json', 'review.json', 'review.receipt.json',
  'gates.jsonl', 'gates.jsonl.tip', 'executor-run.json', 'executor-spawn.json',
  'preflight.json', 'criteria.lock', 'attack.json',
  /* 2.6.82: запись закрытия — факт закрытого задания, а не приёмка. */
  'closure.json',
]);

const USAGE = [
  'Usage: node task-guard.mjs --repo <dir> --staged [--message <text>]',
  '       node task-guard.mjs --repo <dir> --range <from..to>',
  '       node task-guard.mjs --repo <dir> --audit [--range <from..to>]',
  '       node task-guard.mjs --repo <dir> --diagnose [--paths "a,b"]',
  '',
  '  --staged    проверить индексированные изменения (exit 1, если путь не покрыт)',
  '  --range     проверить каждый коммит диапазона (сообщения читаются из коммитов)',
  '  --audit     печатать метки обхода и нарушения; всегда exit 0',
  '  --diagnose  назвать причину, почему задание не активно (--paths — ещё и покрытие)',
  '  --message   сообщение создаваемого коммита для поиска метки (только --staged)',
].join('\n');

/** Блок guard из workflow.config.json с умолчаниями пакета. */
function guardSettings(config) {
  const raw = (config && config.guard && typeof config.guard === 'object' && !Array.isArray(config.guard))
    ? config.guard
    : {};
  const mode = GUARD_MODES.includes(raw.mode) ? raw.mode : 'fail';
  return {
    enabled: raw.enabled === true,
    mode,
    allow: Array.isArray(raw.allow) ? raw.allow.map(String) : [],
    bypassMarker: typeof raw.bypassMarker === 'string' && raw.bypassMarker.trim() !== ''
      ? raw.bypassMarker.trim()
      : DEFAULT_BYPASS_MARKER,
  };
}

/**
 * 0165: та же проверка, но с причиной. Гейт обязан сказать, ПОЧЕМУ задание не
 * стало активным: «вне активного задания» без причины стоило получаса на случай.
 */
function inspectTaskMeta(text) {
  const match = String(text || '').match(/<!--\s*TASK-META\s*([\s\S]*?)-->/u);
  if (!match) return { meta: null, problem: 'нет блока TASK-META в task.md' };
  try {
    const meta = JSON.parse(match[1].trim());
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
      return { meta: null, problem: 'TASK-META должна быть объектом' };
    }
    return { meta, problem: null };
  } catch (error) {
    return { meta: null, problem: 'TASK-META не разбирается как JSON: ' + String(error && error.message ? error.message : error) };
  }
}

function parseTaskMetaSafe(text) {
  return inspectTaskMeta(text).meta;
}

function taskFromMeta(id, dir, meta, {
  hasLock, hasAcceptance, hasClosure, newContract = false, closureInvalid = null,
}) {
  /*
   * 2.6.82: закрытое без приёмки задание — не работа. Оно не расширяет
   * allowedPaths (active=false) и не покрывает свой каталог (open=false);
   * в каталоге остаются только артефакты (см. CLOSED_TASK_ARTIFACTS).
   */
  const closed = hasClosure === true;
  return {
    id: String(meta.id || id),
    dir,
    allowedPaths: Array.isArray(meta.allowedPaths) ? meta.allowedPaths.map(String) : [],
    /*
     * 0139/2.6.110: protectedPaths контракта — единственное, что покрывает
     * контрактный коммит нового задания; allowedPaths он не расширяет.
     */
    protectedPaths: Array.isArray(meta.protectedPaths) ? meta.protectedPaths.map(String) : [],
    active: hasLock && !hasAcceptance && !closed,
    open: !hasAcceptance && !closed,
    accepted: hasAcceptance === true,
    closed,
    newContract: newContract === true,
    /*
     * 2.8.29 (0276): closure.json для high-risk/успешной работы без приёмки —
     * не легитимный терминальный факт. Задание остаётся неактивным, но коммит
     * самой записи закрытия отклоняется (см. closureViolationsOf).
     */
    closureInvalid: closureInvalid === null ? null : String(closureInvalid),
  };
}

/**
 * Состояние заданий в рабочем дереве — для проверки индекса.
 *
 * 0139/2.6.110: options.staged — набор путей индекса. С ним задание, чей
 * task.md отсутствует в HEAD и чьи task.md и criteria.json застейджены вместе
 * без criteria.lock, помечается newContract: это контрактный коммит нового
 * задания. Без options.staged (вызовы проверок) признак остаётся false.
 */
export function coverageFromWorktree(repo, config, options = {}) {
  const tasksDirRel = toPosix(config.tasksDir || 'docs/tasks');
  const tasksDir = path.join(repo, tasksDirRel);
  const staged = options.staged instanceof Set ? options.staged : null;
  const cache = options.cache instanceof Map ? options.cache : new Map();
  /* Дерево HEAD нужно только проверке индекса: у аудита и --range своё дерево. */
  const inHead = staged === null ? null : taskIdsInTree(repo, config, 'HEAD', cache);
  const tasks = [];
  let entries = [];
  try {
    entries = exists(tasksDir) ? fs.readdirSync(tasksDir, { withFileTypes: true }) : [];
  } catch {
    entries = [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = path.join(tasksDir, entry.name);
    const taskMd = path.join(dir, 'task.md');
    if (!exists(taskMd)) continue;
    const meta = parseTaskMetaSafe(readText(taskMd));
    if (!meta) continue;
    const hasLock = exists(path.join(dir, 'criteria.lock'));
    const hasAcceptance = exists(path.join(dir, 'acceptance.json'));
    const hasClosure = exists(path.join(dir, 'closure.json'));
    let closureInvalid = null;
    if (hasClosure && !hasAcceptance) {
      const evidence = successEvidenceFromDirectory(dir);
      closureInvalid = closureInvalidReason({ meta, hasAcceptance, evidence });
    }
    const dirRel = tasksDirRel + '/' + entry.name;
    const newContract = staged !== null
      && !hasLock && !hasAcceptance && !hasClosure
      && !inHead.has(entry.name)
      && staged.has(dirRel + '/task.md')
      && staged.has(dirRel + '/criteria.json');
    tasks.push(taskFromMeta(entry.name, dirRel, meta, {
      hasLock, hasAcceptance, hasClosure, newContract, closureInvalid,
    }));
  }
  return { tasksDirRel, tasks };
}

/**
 * 0139/2.6.110: какие задания уже имеют task.md в дереве ревизии. Нужно, чтобы
 * отличить контрактный коммит НОВОГО задания от правки существующего: правило
 * покрытия protectedPaths действует только для нового контракта. Несуществующая
 * ревизия (корневой коммит или ещё не рождённый HEAD) даёт пустое множество.
 */
function taskIdsInTree(repo, config, rev, cache) {
  const cacheKey = 'ids:' + rev;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const tasksDirRel = toPosix(config.tasksDir || 'docs/tasks');
  const prefix = tasksDirRel + '/';
  const ids = new Set();
  const listing = git(repo, ['ls-tree', '-r', '-z', '--full-tree', rev, '--', tasksDirRel]);
  if (listing.exitCode === 0) {
    for (const chunk of String(listing.stdout || '').split('\u0000')) {
      if (!chunk) continue;
      const match = /^\d+ \w+ [0-9a-f]+\t(.+)$/u.exec(chunk);
      if (!match) continue;
      const file = toPosix(match[1]);
      if (!file.startsWith(prefix) || !file.endsWith('/task.md')) continue;
      const rest = file.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash > 0) ids.add(rest.slice(0, slash));
    }
  }
  cache.set(cacheKey, ids);
  return ids;
}

/**
 * Состояние заданий В ДЕРЕВЕ КОММИТА. Один git ls-tree на коммит (только каталог
 * заданий) и кэш содержимого task.md по blob-хешу: у соседних коммитов
 * контракт обычно тот же самый.
 */
function coverageFromCommit(repo, config, rev, cache) {
  const cacheKey = 'coverage:' + rev;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const tasksDirRel = toPosix(config.tasksDir || 'docs/tasks');
  const prefix = tasksDirRel + '/';
  const tasks = [];
  /* 0139/2.6.110: для newContract нужно знать, было ли задание в предыдущем дереве. */
  const parentIds = taskIdsInTree(repo, config, rev + '^', cache);
  const listing = git(repo, ['ls-tree', '-r', '-z', '--full-tree', rev, '--', tasksDirRel]);
  if (listing.exitCode === 0) {
    const byTask = new Map();
    for (const chunk of String(listing.stdout || '').split('\u0000')) {
      if (!chunk) continue;
      const match = /^\d+ \w+ ([0-9a-f]+)\t(.+)$/.exec(chunk);
      if (!match) continue;
      const file = toPosix(match[2]);
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash <= 0) continue;
      const id = rest.slice(0, slash);
      if (!byTask.has(id)) byTask.set(id, new Map());
      byTask.get(id).set(rest.slice(slash + 1), match[1]);
    }
    for (const [id, files] of byTask) {
      const taskBlob = files.get('task.md');
      if (!taskBlob) continue;
      const blobKey = 'blob:' + taskBlob;
      let text = cache.get(blobKey);
      if (text === undefined) {
        const show = git(repo, ['cat-file', 'blob', taskBlob]);
        text = show.exitCode === 0 ? String(show.stdout || '') : '';
        cache.set(blobKey, text);
      }
      const meta = parseTaskMetaSafe(text);
      if (!meta) continue;
      const hasLock = files.has('criteria.lock');
      const hasAcceptance = files.has('acceptance.json');
      const hasClosure = files.has('closure.json');
      let closureInvalid = null;
      if (hasClosure && !hasAcceptance) {
        const readBlobJson = (name) => {
          const blob = files.get(name);
          if (!blob) return null;
          const key = 'json:' + blob;
          if (cache.has(key)) return cache.get(key);
          const show = git(repo, ['cat-file', 'blob', blob]);
          let value = null;
          if (show.exitCode === 0) {
            try { value = JSON.parse(String(show.stdout || '').replace(/^\uFEFF/u, '')); } catch { value = null; }
          }
          cache.set(key, value);
          return value;
        };
        closureInvalid = closureInvalidReason({
          meta,
          hasAcceptance,
          evidence: successEvidence({ read: readBlobJson }),
        });
      }
      /*
       * 0139/2.6.110: контрактный коммит нового задания — task.md и
       * criteria.json есть в коммите, замка нет, а в дереве предыдущего
       * коммита task.md этого задания ещё не было. Только такой коммит
       * покрывает protectedPaths контракта.
       */
      const newContract = !hasLock && !hasAcceptance && !hasClosure
        && files.has('criteria.json')
        && !parentIds.has(id);
      tasks.push(taskFromMeta(id, prefix + id, meta, {
        hasLock, hasAcceptance, hasClosure, newContract, closureInvalid,
      }));
    }
  }
  const coverage = { tasksDirRel, tasks, rev };
  cache.set(cacheKey, coverage);
  return coverage;
}

function parseNameList(raw) {
  return String(raw || '').split('\u0000').filter(Boolean).map(toPosix);
}

function stagedPaths(repo) {
  const result = git(repo, ['diff', '--cached', '--name-only', '-z', '--']);
  if (result.exitCode !== 0) {
    fail('git diff --cached не выполнился: ' + String(result.stderr || '').trim(), 2);
  }
  return parseNameList(result.stdout);
}

/** Пути одного коммита — без опоры на родителя: работает и для корневого. */
function commitPaths(repo, sha) {
  const result = git(repo, ['diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', sha, '--']);
  if (result.exitCode !== 0) return [];
  return parseNameList(result.stdout);
}

function commitsInRange(repo, range) {
  const result = git(repo, ['rev-list', '--reverse', range, '--']);
  if (result.exitCode !== 0) {
    fail('git rev-list ' + range + ' не выполнился: ' + String(result.stderr || '').trim(), 2);
  }
  return String(result.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function commitMessage(repo, sha) {
  const result = git(repo, ['show', '-s', '--format=%s%n%b', sha]);
  return result.exitCode === 0 ? String(result.stdout || '') : '';
}

function hasMarker(message, marker) {
  const text = String(message || '').toLowerCase();
  const needle = String(marker || '').toLowerCase();
  return needle !== '' && text.includes(needle);
}

function firstLine(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
}

/**
 * Чем покрыт путь: guard.allow, каталог задания (целиком — пока открыто, только
 * артефакты — после закрытия), protectedPaths контракта нового задания,
 * allowedPaths задания, активного в этом дереве.
 */
function coverageHit(rel, coverage, guard) {
  if (matchesAny(rel, guard.allow)) return 'guard.allow';
  for (const task of coverage.tasks) {
    const inside = rel === task.dir || rel.startsWith(task.dir + '/');
    if (inside) {
      if (task.open) return 'каталог задания ' + task.id;
      if (CLOSED_TASK_ARTIFACTS.has(rel.slice(rel.lastIndexOf('/') + 1))) {
        return 'запись задания ' + task.id;
      }
      continue;
    }
    /*
     * 0139/2.6.110: контрактный коммит нового задания покрывает только
     * protectedPaths этого контракта. allowedPaths тут не участвует: у нового
     * задания ещё нет замка (active=false), а расширять правило на код нельзя.
     * После появления criteria.lock правило выключено (newContract=false).
     */
    if (task.newContract && !task.active && task.protectedPaths.length > 0 && matchesAny(rel, task.protectedPaths)) {
      return 'контракт задания ' + task.id;
    }
    if (task.active && task.allowedPaths.length > 0 && matchesAny(rel, task.allowedPaths)) {
      return 'задание ' + task.id;
    }
  }
  return null;
}

/**
 * 2.8.29 (0276): коммит, несущий closure.json недопустимого закрытия
 * (high-risk/успешная работа без acceptance.json), отклоняется. Запись не
 * становится «приёмкой» и не прикрывается меткой обхода.
 *
 * 2.8.30 (0278, R1): для closure.json проверяется ещё и история от контракта
 * до ревизии — удаление зелёного verify/принятого review не открывает закрытие.
 */
function closureViolationsOf(paths, coverage, context = null) {
  const list = [];
  const set = new Set(Array.isArray(paths) ? paths : []);
  const ctx = context && typeof context === 'object' ? context : {};
  const cache = ctx.cache instanceof Map ? ctx.cache : null;
  for (const task of coverage.tasks) {
    if (task.accepted) continue;
    const target = task.dir + '/closure.json';
    if (!set.has(target)) continue;
    let reason = task.closureInvalid;
    if (!reason && ctx.repo && ctx.rev) {
      const history = historicalSuccessEvidence(ctx.repo, ctx.rev, task.dir, { cache });
      if (history.error) {
        reason = 'история успеха недоступна (' + history.error + '): закрытие запрещено (fail-closed)';
      } else if (history.evidence.length > 0) {
        reason = 'история: ' + history.evidence.join('; ')
          + (history.at ? ' (коммит ' + String(history.at).slice(0, 12) + ')' : '');
      }
    }
    if (reason) list.push({ path: target, task: task.id, reason });
  }
  return list;
}

function evaluate(paths, coverage, guard, context = null) {
  const covered = [];
  const uncovered = [];
  const closureViolations = closureViolationsOf(paths, coverage, context);
  const refused = new Set(closureViolations.map((item) => item.path));
  for (const rel of paths) {
    if (refused.has(rel)) {
      uncovered.push(rel);
      continue;
    }
    const hit = coverageHit(rel, coverage, guard);
    if (hit) covered.push({ path: rel, by: hit });
    else uncovered.push(rel);
  }
  return { covered, uncovered, closureViolations };
}

/**
 * 0139/2.6.110: контракты новых заданий в проверяемом дереве — для текста
 * отказа: покрыты только их protectedPaths, остальные проверки надо объявить там.
 */
function contractsOf(coverage) {
  return coverage.tasks
    .filter((task) => task.newContract)
    .map((task) => ({ id: task.id, protectedPaths: task.protectedPaths }));
}

/**
 * 0165: почему у пути нет активного задания. Сканирует каталоги заданий в
 * рабочем дереве и называет причину по каждому, кто не стал активным, и что
 * именно поправить. Только чтение; покрытие не меняет.
 */
function taskDiagnostics(repo, config, paths = []) {
  const tasksDirRel = toPosix(config.tasksDir || 'docs/tasks');
  const tasksDir = path.join(repo, tasksDirRel);
  let entries = [];
  try {
    entries = exists(tasksDir) ? fs.readdirSync(tasksDir, { withFileTypes: true }) : [];
  } catch {
    entries = [];
  }
  const lines = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dirRel = tasksDirRel + '/' + entry.name;
    const dir = path.join(tasksDir, entry.name);
    if (!exists(path.join(dir, 'task.md'))) {
      lines.push(dirRel + ': нет task.md — гейт не видит контракта');
      continue;
    }
    const inspected = inspectTaskMeta(readText(path.join(dir, 'task.md')));
    if (inspected.problem) {
      lines.push(dirRel + ': ' + inspected.problem + ' — задание не считается активным');
      continue;
    }
    if (exists(path.join(dir, 'closure.json'))) {
      lines.push(dirRel + ': задание закрыто (closure.json) — правки оформляются новым заданием');
      continue;
    }
    if (exists(path.join(dir, 'acceptance.json'))) {
      lines.push(dirRel + ': задание принято (acceptance.json) — правки оформляются новым заданием');
      continue;
    }
    if (!exists(path.join(dir, 'criteria.lock'))) {
      lines.push(dirRel + ': нет criteria.lock — контракт не заперт, задание не активно (node spec/scripts/task-hash.mjs --task ' + dirRel + ' --repo . --write)');
      continue;
    }
    const allowed = Array.isArray(inspected.meta.allowedPaths) ? inspected.meta.allowedPaths.map(String) : [];
    const uncovered = paths.filter((rel) => !matchesAny(rel, allowed));
    if (paths.length > 0 && uncovered.length > 0) {
      lines.push(dirRel + ': активное задание, но allowedPaths не покрывает: ' + uncovered.join(', ')
        + ' (allowedPaths: ' + (allowed.length > 0 ? allowed.join(', ') : 'пусто') + ')');
    }
  }
  return lines;
}

/** Один коммит: метка из его сообщения, покрытие — из его дерева. */
function evaluateCommit(repo, config, guard, rev, cache) {
  const message = commitMessage(repo, rev);
  const paths = commitPaths(repo, rev);
  const coverage = coverageFromCommit(repo, config, rev, cache);
  const historyContext = { repo, rev, cache };
  const closureViolations = closureViolationsOf(paths, coverage, historyContext);
  if (hasMarker(message, guard.bypassMarker)) {
    /*
     * 0109 (WC-75): метка обхода действует только на документацию. Коммит,
     * который ею прикрывает lib/check/spec/tools/structure, отклоняется: это
     * ровно тот путь, которым 2.6.51–2.6.61 выходили мимо контракта.
     */
    const verdict = bypassViolation(paths);
    const risky = verdict.risky;
    if (!verdict.ok || closureViolations.length > 0) {
      return {
        rev,
        message,
        bypass: true,
        covered: [],
        uncovered: [...risky, ...closureViolations.map((item) => item.path)],
        closureViolations,
        bypassViolation: !verdict.ok
          ? 'метка ' + guard.bypassMarker + ' не действует на защищённые пути: ' + risky.slice(0, 3).join(', ')
          : 'метка ' + guard.bypassMarker + ' не прикрывает закрытие high-risk/успешной работы без приёмки',
      };
    }
    return { rev, message, bypass: true, covered: paths.map((p) => ({ path: p, by: 'bypass' })), uncovered: [] };
  }
  const result = evaluate(paths, coverage, guard, historyContext);
  return {
    rev,
    message,
    bypass: false,
    covered: result.covered,
    uncovered: result.uncovered,
    closureViolations: result.closureViolations,
    contracts: contractsOf(coverage),
  };
}

function guardRel(repo) {
  return toPosix(path.relative(repo, HERE)) || 'docs/subagent-workflow/scripts/task-guard.mjs';
}

function hints(repo, guard) {
  return [
    'Покрытие (D3): allowedPaths задания, активного в том же коммите (criteria.lock есть,',
    'acceptance.json нет), каталог задания (после закрытия — его артефакты), guard.allow',
    'или метка обхода в сообщении коммита.',
    'Осознанный обход — метка "' + guard.bypassMarker + '" в сообщении коммита, например:',
    '  git commit -m "hotfix [' + guard.bypassMarker + ': причина]"',
    'След обхода остаётся в аудите: node ' + guardRel(repo) + ' --repo . --audit',
    'git commit --no-verify / git push --no-verify пропускают хуки целиком — следа не будет.',
  ];
}

/**
 * 0139/2.6.110: отказ для непокрытого пути объясняет правило контрактного
 * коммита — покрыты только protectedPaths контракта, проверки вне их
 * объявляются в protectedPaths, а не меткой.
 */
function contractHint(contracts) {
  const lines = [];
  for (const contract of contracts || []) {
    const paths = contract.protectedPaths.length > 0 ? contract.protectedPaths.join(', ') : 'пусто';
    lines.push('  контракт нового задания ' + contract.id + ' покрывает только protectedPaths (' + paths
      + '): проверки вне protectedPaths надо объявить в protectedPaths контракта');
  }
  return lines;
}

function printStagedUncovered(repo, result, guard, contracts, diagnostics = []) {
  const closures = Array.isArray(result.closureViolations) ? result.closureViolations : [];
  const header = closures.length > 0
    ? 'task-guard: коммит отклонён — недопустимое закрытие high-risk/успешной работы без приёмки'
    : (guard.mode === 'warn'
      ? 'task-guard: WARN — изменение вне активного задания (guard.mode=warn, коммит не отклонён)'
      : 'task-guard: коммит отклонён — изменение вне активного задания');
  const lines = [header];
  const closurePaths = new Set(closures.map((item) => item.path));
  for (const rel of result.uncovered) {
    if (!closurePaths.has(rel)) lines.push('  не покрыт: ' + rel);
  }
  for (const item of closures) lines.push('  запрещённое закрытие: ' + item.path + ' — ' + item.reason);
  /* 0165: причина, а не только констатация. Не больше десяти строк — отказ читают. */
  if (diagnostics.length > 0) {
    const shown = diagnostics.slice(0, 10);
    lines.push('  причин неактивности: ' + diagnostics.length);
    for (const line of shown) lines.push('  ПРИЧИНА ' + line);
    if (diagnostics.length > shown.length) lines.push('  … ещё ' + (diagnostics.length - shown.length));
  }
  lines.push(...contractHint(contracts));
  lines.push('');
  lines.push(...hints(repo, guard));
  console.error(lines.join('\n'));
}

function printRangeUncovered(repo, range, failures, guard) {
  const header = guard.mode === 'warn'
    ? 'task-guard: WARN — в диапазоне есть коммиты вне заданий (guard.mode=warn, пуш не отклонён)'
    : 'task-guard: пуш отклонён — в диапазоне есть коммиты вне активных заданий';
  const lines = [header, '  диапазон: ' + range];
  const contracts = [];
  for (const failure of failures) {
    lines.push('  ' + failure.rev.slice(0, 12) + ' ' + firstLine(failure.message) + ' — не покрыт: ' + failure.uncovered.join(', '));
    for (const item of failure.closureViolations || []) {
      lines.push('    запрещённое закрытие: ' + item.path + ' — ' + item.reason);
    }
    for (const contract of failure.contracts || []) {
      if (!contracts.some((seen) => seen.id === contract.id)) contracts.push(contract);
    }
  }
  lines.push(...contractHint(contracts));
  lines.push('');
  lines.push(...hints(repo, guard));
  console.error(lines.join('\n'));
}

function checkRange(repo, config, guard, range) {
  const cache = new Map();
  const commits = commitsInRange(repo, range);
  const failures = [];
  for (const rev of commits) {
    const result = evaluateCommit(repo, config, guard, rev, cache);
    if (result.uncovered.length > 0) failures.push(result);
  }
  if (failures.length === 0) return 0;
  printRangeUncovered(repo, range, failures, guard);
  const closureViolation = failures.some((item) => (item.closureViolations || []).length > 0);
  return closureViolation || guard.mode !== 'warn' ? 1 : 0;
}

function auditRange(repo, config, guard, range) {
  const cache = new Map();
  const commits = commitsInRange(repo, range);
  const lines = ['task-guard: аудит диапазона ' + range + ' (коммитов: ' + commits.length + ')'];
  let markers = 0;
  let violations = 0;
  for (const rev of commits) {
    const result = evaluateCommit(repo, config, guard, rev, cache);
    const short = rev.slice(0, 12);
    const subject = firstLine(result.message);
    if (result.bypass) {
      markers += 1;
      lines.push('  ' + short + ' ' + subject + ' — обход по метке "' + guard.bypassMarker + '"');
      if (result.uncovered.length > 0) {
        violations += result.uncovered.length;
        lines.push('    нарушение: ' + result.uncovered.join(', '));
        for (const item of result.closureViolations || []) {
          lines.push('    запрещённое закрытие: ' + item.path + ' — ' + item.reason);
        }
      }
      continue;
    }
    if (result.uncovered.length === 0) {
      lines.push('  ' + short + ' ' + subject + ' — покрыт (' + result.covered.length + ')');
      continue;
    }
    violations += result.uncovered.length;
    lines.push('  ' + short + ' ' + subject + ' — не покрыт: ' + result.uncovered.join(', '));
    for (const item of result.closureViolations || []) {
      lines.push('    запрещённое закрытие: ' + item.path + ' — ' + item.reason);
    }
  }
  lines.push('  итог: меток обхода ' + markers + ', непокрытых путей ' + violations);
  console.log(lines.join('\n'));
  return 0;
}

function auditStaged(repo, config, guard) {
  /* 0139/2.6.110: аудит показывает то же покрытие, что и --staged: контракт нового задания. */
  const paths = stagedPaths(repo);
  const coverage = coverageFromWorktree(repo, config, { staged: new Set(paths) });
  const historyContext = { repo, rev: headCommit(repo), cache: new Map() };
  const result = evaluate(paths, coverage, guard, historyContext);
  const lines = ['task-guard: аудит индекса (сообщение создаваемого коммита здесь недоступно — его видит commit-msg)'];
  for (const rel of result.uncovered) lines.push('  не покрыт: ' + rel);
  lines.push('  итог: покрыто ' + result.covered.length + ', не покрыто ' + result.uncovered.length);
  console.log(lines.join('\n'));
  return 0;
}

function main() {
  const argv = parseArgv(process.argv.slice(2));
  if (argv.help) {
    console.log(USAGE);
    return 0;
  }
  const repo = path.resolve(String(argv.repo || process.cwd()));
  if (!exists(repo)) fail('нет каталога: ' + repo, 2);
  const audit = Boolean(argv.audit);
  const diagnose = Boolean(argv.diagnose);
  const staged = Boolean(argv.staged);
  const rangeValue = argv.range;
  const range = typeof rangeValue === 'string' ? rangeValue.trim() : null;
  if (rangeValue === true) fail('--range требует значение <from..to>', 2);
  if (staged && range) fail('--staged и --range вместе не поддерживаются', 2);
  if (!staged && !range && !audit && !diagnose) {
    console.log(USAGE);
    return 2;
  }
  if (range !== null && (range === '' || range.startsWith('-'))) {
    fail('--range: ожидается <from..to>, получено "' + range + '"', 2);
  }

  const config = loadConfig(repo);
  const guard = guardSettings(config);
  /* 0165: причины неактивности без попытки коммита: --diagnose [--paths "a,b"]. */
  if (diagnose) {
    const declared = String(argv.paths || '').split(/[,;]/u).map((value) => value.trim()).filter((value) => value !== '');
    const lines = taskDiagnostics(repo, config, declared);
    for (const line of lines) console.log('ПРИЧИНА ' + line);
    console.log('task-guard: диагностика — причин ' + lines.length);
    return 0;
  }
  /*
   * 2.6.87: выключенный guard — это выключенный аудит и --range, а не отказ от
   * обязательности задания. Проверка индекса идёт при любом значении флага;
   * отличается только аудит и проверка диапазона.
   */
  if (audit) {
    if (!guard.enabled) {
      console.log('task-guard: guard выключен (guard.enabled !== true) — аудит не выполняется');
      return 0;
    }
    if (range !== null) return auditRange(repo, config, guard, range);
    return auditStaged(repo, config, guard);
  }
  if (!staged && !guard.enabled) {
    console.log('task-guard: guard выключен (guard.enabled !== true) — --range не проверяется; задание обязательно для --staged');
    return 0;
  }
  /*
   * 2.8.29 (0276): mode=off больше не отключает --staged целиком — проверка
   * недопустимого закрытия high-risk/успешной работы остаётся fail-closed.
   * Для --range прежнее поведение mode=off сохранено ранним выходом выше.
   */
  if (!staged && guard.enabled && guard.mode === 'off') return 0;

  if (staged) {
    /*
     * Сообщение создаваемого коммита передаёт commit-msg: у индекса его нет.
     * Для --range --message не используется — там сообщения читаются из коммитов.
     */
    const paths = stagedPaths(repo);
    const message = typeof argv.message === 'string' ? argv.message : '';
    const coverage = coverageFromWorktree(repo, config, { staged: new Set(paths) });
    const historyContext = { repo, rev: headCommit(repo), cache: new Map() };
    const closureViolations = closureViolationsOf(paths, coverage, historyContext);
    if (hasMarker(message, guard.bypassMarker)) {
      /* 0109 (WC-75): та же проверка, что и для готовых коммитов: метка не прикрывает код. */
      const verdict = bypassViolation(paths);
      if (!verdict.ok || closureViolations.length > 0) {
        if (!verdict.ok) {
          console.error('task-guard: метка "' + guard.bypassMarker + '" не действует на защищённые пути: ' + verdict.risky.slice(0, 3).join(', '));
          console.error('task-guard: нужен контракт задачи (allowedPaths) и артефакты ворот, а не метка');
        }
        for (const item of closureViolations) {
          console.error('task-guard: метка "' + guard.bypassMarker + '" не прикрывает закрытие без приёмки: ' + item.path + ' — ' + item.reason);
        }
        if (closureViolations.length > 0 && verdict.ok) {
          console.error('task-guard: закрытие high-risk/успешной работы без приёмки не допускается и под меткой');
        }
        return 1;
      }
      console.log('task-guard: обход по метке "' + guard.bypassMarker + '" — коммит допущен, след остаётся в аудите');
      return 0;
    }
    /*
     * 0139/2.6.110: индексу передаём набор путей, чтобы coverageFromWorktree
     * увидел контрактный коммит нового задания и его protectedPaths.
     */
    const result = evaluate(paths, coverage, guard, historyContext);
    if (result.uncovered.length === 0 && result.closureViolations.length === 0) return 0;
    printStagedUncovered(repo, result, guard, contractsOf(coverage), taskDiagnostics(repo, config, paths));
    if (result.closureViolations.length > 0) return 1;
    /* При выключенном флаге режим warn не смягчает: задание обязательно (2.6.87). */
    return guard.enabled && (guard.mode === 'warn' || guard.mode === 'off') ? 0 : 1;
  }

  return checkRange(repo, config, guard, range);
}

/* CLI запускается только при прямом вызове: модуль импортируют проверки. */
if (isMainModule(import.meta.url)) {
  try {
    process.exit(main());
  } catch (error) {
    console.error('task-guard: ' + (error && error.message ? error.message : error));
    process.exit(error && error.exitCode ? error.exitCode : 2);
  }
}
