/**
 * 0261 C1: в DSH 0.3.0 ToolExecutionInput.parent — объект { token, … }.
 * Сторож ожиданий должен восстановить корень вложенного вызова по parent.token.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-parent-token-'));
process.env.WF_WAITS_DIR = path.join(dir, 'waits');
const root = path.join(dir, 'root');
fs.mkdirSync(root, { recursive: true });

const { registerWaitGuard } = await import(new URL('../../../../plugin/lib/wait-guard.js', import.meta.url).href);
const registered = [];
const ctx = {
  on(event, handler) { registered.push({ event, handler }); },
  tools: { guard(handler) { registered.push({ event: 'guard', handler }); } },
};
registerWaitGuard(ctx, { roots: [root] });
const sessionEvent = registered.find((entry) => entry.event === 'session/event');
const pre = registered.find((entry) => entry.event === 'tools/pre-execute');
if (!sessionEvent || !pre) {
  console.error('PARENT-TOKEN FAIL: нет подписок session/event или tools/pre-execute');
  process.exit(1);
}
sessionEvent.handler({ cwd: root }, { type: 'tool/call', data: { callId: 'pt-1' } });
const decision = await pre.handler(
  { name: 'pwsh', arguments: { command: 'Start-Sleep -Seconds 61' }, parent: { token: 'pt-1' } },
  async () => ({ kind: 'allow' }),
);
const key = crypto.createHash('sha256').update(root).digest('hex').slice(0, 12);
const journal = path.join(process.env.WF_WAITS_DIR, key + '.jsonl');
let last = null;
try {
  last = JSON.parse(fs.readFileSync(journal, 'utf8').trim().split('\n').pop());
} catch {
  /* журнала нет — ниже отказ с причиной */
}
fs.rmSync(dir, { recursive: true, force: true });
const denied = decision && decision.kind === 'deny';
if (denied && last && last.root === root && last.attribution === 'call') {
  console.log('PARENT-TOKEN OK: attribution=call');
  process.exit(0);
}
console.error('PARENT-TOKEN FAIL: ' + (!denied
  ? 'ожидался deny, пришло ' + JSON.stringify(decision)
  : 'атрибуция не call: ' + (last ? last.attribution : 'нет журнала')));
process.exit(1);
