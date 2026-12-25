/*
 * Сопоставление glob-шаблонов и хеши protected-файлов.
 *
 * 0275 (2.8.28): вынесено из repository.js, чтобы адаптер оставался в
 * пределах порога раскладки; публичные имена по-прежнему отдаёт state.js.
 *
 * Индекс компилирует glob один раз, держит список файлов на шаблон и
 * переиспользует объединение шаблонов внутри одного чтения доски. Семантика
 * globToRegExp/matchesAny не меняется: индекс — только ускоритель.
 */
import fs from 'node:fs';
import path from 'node:path';
import { toPosix, fromPosix, sha256Bytes } from './primitives.js';

const GLOB_CACHE = new Map();
const GLOB_CACHE_LIMIT = 8192;

export function globToRegExp(pattern) {
  const source = toPosix(pattern);
  const cached = GLOB_CACHE.get(source);
  if (cached !== undefined) return cached;
  let regex = '^';
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '*') {
      if (source[i + 1] === '*') {
        i += 1;
        if (source[i + 1] === '/') {
          i += 1;
          regex += '(?:.*/)?';
        } else {
          regex += '.*';
        }
      } else {
        regex += '[^/]*';
      }
    } else if (char === '?') {
      regex += '[^/]';
    } else if (char === '[') {
      const end = source.indexOf(']', i + 1);
      if (end === -1) regex += '\\[';
      else {
        regex += source.slice(i, end + 1);
        i = end;
      }
    } else {
      regex += char.replace(/[.+^\${}()|\\]/g, '\\$&');
    }
  }
  const compiled = new RegExp(regex + '$');
  if (GLOB_CACHE.size >= GLOB_CACHE_LIMIT) GLOB_CACHE.clear();
  GLOB_CACHE.set(source, compiled);
  return compiled;
}

export function matchesAny(file, patterns) {
  const value = toPosix(file);
  return (patterns || []).some((pattern) => globToRegExp(pattern).test(value));
}

const GLOB_MAGIC = /[*?[]/;

export function createMatchIndex(repoFiles, hashCache = new Map()) {
  const files = [...(repoFiles || [])].sort();
  return {
    repoFiles: files,
    repoFileSet: new Set(files),
    patternMatches: new Map(),
    includeCache: new Map(),
    statCache: new Map(),
    hashCache,
  };
}

function lowerBound(files, value) {
  let lo = 0;
  let hi = files.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (files[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function prefixRange(files, prefix) {
  const start = lowerBound(files, prefix);
  let lo = start;
  let hi = files.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (files[mid].startsWith(prefix)) lo = mid + 1;
    else hi = mid;
  }
  return [start, lo];
}

/** `dir/**` без прочих масок — это префикс; остальное проверяется regexp-ом. */
function staticPrefix(pattern) {
  if (!pattern.endsWith('/**')) return null;
  const head = pattern.slice(0, -3);
  if (head.length === 0 || GLOB_MAGIC.test(head)) return null;
  return head + '/';
}

function filesForPattern(index, pattern) {
  const key = toPosix(String(pattern));
  const cached = index.patternMatches.get(key);
  if (cached !== undefined) return cached;
  let files;
  if (!GLOB_MAGIC.test(key)) {
    /* Точный путь: без сканирования всего индекса. */
    files = index.repoFileSet.has(key) ? [key] : [];
  } else {
    const prefix = staticPrefix(key);
    if (prefix !== null) {
      const [start, end] = prefixRange(index.repoFiles, prefix);
      files = index.repoFiles.slice(start, end);
    } else {
      const regex = globToRegExp(key);
      files = index.repoFiles.filter((file) => regex.test(file));
    }
  }
  index.patternMatches.set(key, files);
  return files;
}

function filesForPatterns(index, patterns) {
  const list = Array.isArray(patterns) ? patterns.map(String) : [];
  if (list.length === 0) return [];
  const cacheKey = JSON.stringify(list);
  const cached = index.includeCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const set = new Set();
  for (const pattern of list) {
    for (const file of filesForPattern(index, pattern)) set.add(file);
  }
  const files = [...set].sort();
  index.includeCache.set(cacheKey, files);
  return files;
}

function excludeFromFiles(index, files, exclude) {
  let result = files;
  for (const pattern of exclude || []) {
    const matched = filesForPattern(index, pattern);
    if (matched.length === 0) continue;
    const set = new Set(matched);
    result = result.filter((file) => !set.has(file));
    if (result.length === 0) break;
  }
  return result;
}

/** Hash the protected files of one task, with a per-run stat cache. */
export function hashProtectedFiles(root, meta, taskRel, { repoFiles, hashCache, index } = {}) {
  const patterns = meta && Array.isArray(meta.protectedPaths) ? meta.protectedPaths : [];
  if (patterns.length === 0) return [];
  const exclude = [
    '.git/**',
    'node_modules/**',
    String(taskRel) + '/**',
    ...(meta && Array.isArray(meta.hashExclude) ? meta.hashExclude : []),
  ];
  const files = index
    ? excludeFromFiles(index, filesForPatterns(index, patterns), exclude)
    : (repoFiles || []).filter((file) => matchesAny(file, patterns) && !matchesAny(file, exclude));
  const cache = index ? index.hashCache : hashCache;
  return files.slice().sort().map((file) => {
    const absolute = path.join(root, fromPosix(file));
    let stat;
    if (index) {
      if (index.statCache.has(absolute)) {
        stat = index.statCache.get(absolute);
      } else {
        try {
          stat = fs.statSync(absolute);
        } catch {
          stat = null;
        }
        index.statCache.set(absolute, stat);
      }
    } else {
      try {
        stat = fs.statSync(absolute);
      } catch {
        stat = null;
      }
    }
    if (!stat) return { path: file, sha256: null };
    const key = absolute + '\0' + stat.mtimeMs + '\0' + stat.size;
    if (cache && cache.has(key)) return { path: file, sha256: cache.get(key) };
    let hash = null;
    try {
      hash = sha256Bytes(fs.readFileSync(absolute));
    } catch {
      hash = null;
    }
    if (cache) cache.set(key, hash);
    return { path: file, sha256: hash };
  });
}
