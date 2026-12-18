/** 0267 C3: секция Workflow в панели сессии рисует корень, движок, сторожа, задачи. */
import assert from 'node:assert/strict';
import { makeReact, loadClient, applyPlugin, textOf, elements, delay } from './_harness.mjs';

const ROOT = '/home/example/default-workspace';
const STATUS = {
  plugin: { name: 'dsh-workflow-console', version: '0.9.43' },
  roots: [{ path: ROOT, exists: true }, { path: '/home/example/other', exists: true }],
  root: ROOT,
  engine: { installed: true, version: '2.8.24', mode: 'local' },
  guard: { policy: 'fail', guardStatus: { registered: true }, registration: { preExecute: true, postExecute: true } },
};
const TASKS = {
  counts: { incomplete: 0, contract: 1, attack: 0, lock: 0, red: 0, green: 0, accepted: 2, remarks: 0 },
  tasks: [{ id: '1' }, { id: '2' }, { id: '3' }],
};
const calls = [];
globalThis.fetch = async (url) => {
  const u = new URL(url, 'http://localhost');
  calls.push(u.pathname + u.search);
  let payload = {};
  if (u.pathname === '/workflow/api/status') payload = u.searchParams.has('root') ? STATUS : { roots: STATUS.roots };
  else if (u.pathname === '/workflow/api/tasks') payload = TASKS;
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
};
const R = makeReact();
const plugin = await loadClient(R.React);
let slots;
try {
  slots = applyPlugin(plugin);
} catch (error) {
  console.error('SECTION FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
const registration = slots.find((s) => s.options.name === 'conversation.session.panel.section');
if (!registration) {
  console.error('SECTION FAIL: секция Workflow не зарегистрирована в conversation.session.panel.section');
  process.exit(1);
}
try {
  assert.equal(registration.options.id, 'workflow');
  assert.equal(typeof registration.options.label, 'function');
  assert.equal(registration.options.label(), 'Workflow');
  assert.ok(Number.isFinite(registration.options.order), 'order числовой');
  assert.equal(typeof registration.component, 'function');
  const props = {
    sessionId: 's1',
    useProjection: (name) => (name === 'workingDirectory' ? ROOT : undefined),
    useSessions: (selector) => selector({ byId: { s1: { cwd: ROOT } } }),
    useTheme: (selector) => selector({ active: { colorScheme: 'dark' } }),
    useMediaQuery: () => false,
    presentation: 'docked',
    dismissOverlay() {},
  };
  R.render(() => registration.component(props));
  R.drain();
  await delay(30);
  const tree = R.render(() => registration.component(props));
  const text = textOf(tree);
  assert.match(text, /default-workspace/u, 'корень назван');
  assert.match(text, /движок v2\.8\.24/u, 'версия движка');
  assert.match(text, /сторож: fail/u, 'политика сторожа');
  assert.match(text, /pre\+post/u, 'подписки сторожа');
  assert.match(text, /в работе 1/u, 'задачи в работе');
  assert.match(text, /принято 2/u, 'принятые задачи');
  const rows = elements(tree).filter((e) => e.props && e.props['data-session-panel-row'] !== undefined);
  assert.ok(rows.length >= 3, 'строки панели сессии: ' + rows.length);
  const wrap = elements(tree).find((e) => e.props && e.props['data-workflow-section'] !== undefined);
  assert.ok(wrap, 'контейнер data-workflow-section');
  assert.equal(wrap.props['data-color-scheme'], 'dark', 'useTheme отдаёт colorScheme');
  assert.ok(calls.some((c) => c.startsWith('/workflow/api/status?root=') && decodeURIComponent(c).includes(ROOT)), 'status по корню сессии');
  assert.ok(calls.some((c) => c.startsWith('/workflow/api/tasks?root=')), 'tasks по корню сессии');
  console.log('SECTION OK: секция Workflow — строки ' + rows.length + ', движок 2.8.24, сторож fail, задачи 1/2');
} catch (error) {
  console.error('SECTION FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
