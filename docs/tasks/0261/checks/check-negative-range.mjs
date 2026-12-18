/** 0261 C3 (negative): engines.dsh не пускает 0.4.0. */
import fs from 'node:fs';
import { satisfies } from './_semver.mjs';

const pkg = JSON.parse(fs.readFileSync(new URL('../../../../plugin/package.json', import.meta.url), 'utf8'));
const dsh = pkg.engines && pkg.engines.dsh;
if (typeof dsh !== 'string' || dsh.trim() === '') {
  console.error('NEGATIVE FAIL: engines.dsh отсутствует');
  process.exit(1);
}
if (satisfies('0.4.0', dsh)) {
  console.error('NEGATIVE FAIL: engines.dsh пускает 0.4.0: ' + dsh);
  process.exit(1);
}
console.log('NEGATIVE OK: 0.4.0 отвергнут (' + dsh + ')');
