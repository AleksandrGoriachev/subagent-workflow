/**
 * 0261: минимальное сравнение версий для проверки engines.dsh
 * (SemVer: prerelease меньше release того же x.y.z; числовые id сравниваются
 * численно, числовой id меньше буквенного). includePrerelease — как у DSH.
 */
function parse(v) {
  const m = String(v).trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/u);
  if (!m) throw new Error('не версия: ' + v);
  return { main: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : null };
}
export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (x.main[i] !== y.main[i]) return x.main[i] < y.main[i] ? -1 : 1;
  }
  if (!x.pre && !y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  const n = Math.max(x.pre.length, y.pre.length);
  for (let i = 0; i < n; i += 1) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/u.test(p);
    const qn = /^\d+$/u.test(q);
    if (pn && qn) {
      if (Number(p) !== Number(q)) return Number(p) < Number(q) ? -1 : 1;
    } else if (pn !== qn) {
      return pn ? -1 : 1;
    } else if (p !== q) {
      return p < q ? -1 : 1;
    }
  }
  return 0;
}
export function satisfies(version, range) {
  const tokens = String(range || '').trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return false;
  for (const token of tokens) {
    const m = token.match(/^(>=|<=|>|<|=)?(.+)$/u);
    if (!m) return false;
    const op = m[1] || '=';
    const c = compare(version, m[2]);
    if (op === '>=' && !(c >= 0)) return false;
    if (op === '>' && !(c > 0)) return false;
    if (op === '<=' && !(c <= 0)) return false;
    if (op === '<' && !(c < 0)) return false;
    if (op === '=' && c !== 0) return false;
  }
  return true;
}
