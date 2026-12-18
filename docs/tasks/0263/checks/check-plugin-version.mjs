/** 0263 C1: PLUGIN_VERSION в plugin/lib/compat.js совпадает с plugin/package.json. */
import fs from 'node:fs';

const compat = fs.readFileSync(new URL('../../../../plugin/lib/compat.js', import.meta.url), 'utf8');
const pkg = JSON.parse(fs.readFileSync(new URL('../../../../plugin/package.json', import.meta.url), 'utf8'));
const m = compat.match(/export const PLUGIN_VERSION = '([^']+)'/u);
const pv = m ? m[1] : '';
const version = String(pkg.version || '');
if (pv !== '0.9.42' || version !== '0.9.42' || pv !== version) {
  console.error('PLUGIN_VERSION не совпадает: compat=' + JSON.stringify(pv) + ' package=' + JSON.stringify(version));
  process.exit(1);
}
console.log('PLUGIN-VERSION OK: ' + pv);
