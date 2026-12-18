/** 0269 C1: запись 0267 в реестре отклонений тени валидна и покрывает конфликт; сводка тени сходится. */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evidenceConflicts, deviationCovers, readDeviations } from '../../../../spec/scripts/engine-shadow-summary.mjs';

const PKG = fileURLToPath(new URL('../../../../', import.meta.url));
const registry = JSON.parse(fs.readFileSync(path.join(PKG, 'docs/shadow-deviations.json'), 'utf8'));
const entry = Array.isArray(registry.entries) ? registry.entries.find((item) => item && item.task === '0267') : null;
if (!entry) {
  console.error('SHADOW-REGISTRY FAIL: нет записи 0267 в docs/shadow-deviations.json');
  process.exit(1);
}
const dev = readDeviations(PKG);
if (!dev.ok) {
  console.error('SHADOW-REGISTRY FAIL: реестр невалиден: ' + (dev.problems || []).join('; '));
  process.exit(1);
}
const conflicts = evidenceConflicts(PKG, '0267').conflicts;
if (!deviationCovers(entry, conflicts)) {
  console.error('SHADOW-REGISTRY FAIL: запись 0267 не покрывает конфликт (' + JSON.stringify(conflicts) + ')');
  process.exit(1);
}
const run = spawnSync(process.execPath, ['spec/scripts/engine-shadow-summary.mjs'], { cwd: PKG, encoding: 'utf8', timeout: 90000 });
const out = String(run.stdout || '') + String(run.stderr || '');
if (run.status !== 0 || !/расхождений 0/u.test(out) || !/WAIV 0267/u.test(out)) {
  console.error('SHADOW-REGISTRY FAIL: сводка тени exit=' + run.status + ' ' + out.trim().split('\n').slice(-3).join(' | '));
  process.exit(1);
}
console.log('SHADOW-REGISTRY OK: 0267 в реестре, сводка тени exit 0, расхождений 0');
