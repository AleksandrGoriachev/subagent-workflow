/** 0270 C6 (negative): сессия вне корней панели — секция ничего не рисует, чужих запросов нет. */
import assert from 'node:assert/strict';
import { makeReact, loadClient, applyPlugin, delay } from './_harness.mjs';

const OUTSIDE = '/tmp/workflow-outside';
const ROOT = '/home/example/default-workspace';
const calls = [];
globalThis.fetch = async (url) => {
  const u = new URL(url, 'http://localhost');
  calls.push(u.pathname + u.search);
  let payload = {};
  if (u.pathname === '/workflow/api/status') payload = u.searchParams.has('root') ? { root: ROOT } : { roots: [{ path: ROOT, exists: true }] };
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
};
const R = makeReact();
const plugin = await loadClient(R.React);
let slots;
try {
  slots = applyPlugin(plugin);
} catch (error) {
  console.error('NEGATIVE-0270 FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
const registration = slots.find((s) => s.options.name === 'conversation.session.panel.section');
if (!registration) {
  console.error('NEGATIVE-0270 FAIL: секция Workflow не зарегистрирована');
  process.exit(1);
}
try {
  const props = {
    sessionId: 's1',
    useProjection: (name) => (name === 'workingDirectory' ? OUTSIDE : undefined),
    useSessions: (selector) => selector({ byId: { s1: { cwd: OUTSIDE } } }),
    useTheme: (selector) => selector({ active: { colorScheme: 'light' } }),
    presentation: 'docked',
    dismissOverlay() {},
  };
  const first = R.render(() => registration.component(props));
  assert.equal(first, null, 'до данных секция пуста');
  R.drain();
  await delay(30);
  const tree = R.render(() => registration.component(props));
  assert.equal(tree, null, 'вне корней секция возвращает null');
  assert.ok(!calls.some((c) => c.includes('/api/tasks')), 'нет запроса задач вне корней');
  assert.ok(!calls.some((c) => c.includes('?root=')), 'нет запросов с чужим root: ' + calls.join(','));
  console.log('NEGATIVE-0270 OK: вне корней секция null, вызовы: ' + calls.join(' '));
} catch (error) {
  console.error('NEGATIVE-0270 FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
