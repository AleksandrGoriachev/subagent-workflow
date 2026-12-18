/** 0261 C2: plugin/package.json — version 0.9.42, engines.dsh пускает 0.2.2-rc.5 и 0.3.0-rc.x. */
import fs from 'node:fs';
import { satisfies } from './_semver.mjs';

const pkg = JSON.parse(fs.readFileSync(new URL('../../../../plugin/package.json', import.meta.url), 'utf8'));
const version = String(pkg.version || '');
const dsh = pkg.engines && pkg.engines.dsh;
const problems = [];
if (version !== '0.9.42') problems.push('version=' + version + ' вместо 0.9.42');
if (typeof dsh !== 'string' || dsh.trim() === '') problems.push('engines.dsh отсутствует');
else {
  for (const v of ['0.2.2-rc.5', '0.3.0-rc.3', '0.3.0-rc.4']) {
    if (!satisfies(v, dsh)) problems.push('engines.dsh не пускает ' + v);
  }
}
if (problems.length > 0) {
  console.error('MANIFEST FAIL: ' + problems.join('; ') + ' (engines.dsh=' + JSON.stringify(dsh) + ')');
  process.exit(1);
}
console.log('MANIFEST OK: version=' + version + ' engines.dsh=' + dsh);
