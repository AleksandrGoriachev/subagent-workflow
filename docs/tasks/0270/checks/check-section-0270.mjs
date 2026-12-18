/** 0270 C2: секция Workflow рисует активные задачи и замечания по /api/tasks. */
import assert from 'node:assert/strict';
import { makeReact, loadClient, applyPlugin, textOf, elements, delay } from './_harness.mjs';

const ROOT = '/home/example/default-workspace';
const STATUS = {
  plugin: { name: 'dsh-workflow-console', version: '0.9.43' },
  roots: [{ path: ROOT, exists: true }],
  root: ROOT,
  engine: { installed: true, version: '2.8.24', mode: 'local' },
  guard: { policy: 'fail', guardStatus: { registered: true }, registration: { preExecute: true, postExecute: true } },
};
const TASKS = {
  counts: { incomplete: 0, contract: 1, attack: 0, lock: 1, red: 1, green: 1, accepted: 2, remarks: 1 },
  tasks: [
    { id: '0001', title: 'Старая задача', stage: 'accepted' },
    { id: '0268', title: 'Замечания по обмену', stage: 'remarks' },
    { id: '0269', title: 'Секция панели', stage: 'red' },
    { id: '0270', title: 'Контракт задачи', stage: 'contract' },
    { id: '0271', title: 'Замок задачи', stage: 'lock' },
    { id: '0272', title: 'Зелёный прогон', stage: 'green' },
  ],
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

try {
  const R = makeReact();
  const plugin = await loadClient(R.React);
  const slots = applyPlugin(plugin);
  const registration = slots.find((s) => s.options.name === 'conversation.session.panel.section');
  assert.ok(registration, 'секция Workflow не зарегистрирована');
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
  await delay(40);
  const tree = R.render(() => registration.component(props));
  const text = textOf(tree).replace(/\s+/g, ' ');
  const rows = elements(tree).filter((e) => e.props && e.props['data-session-panel-row'] !== undefined);
  const active = rows.find((e) => e.props['data-workflow-row'] === 'tasks-active');
  const attention = rows.find((e) => e.props['data-workflow-row'] === 'tasks-attention');
  assert.ok(active, 'нет строки data-workflow-row="tasks-active"');
  assert.ok(attention, 'нет строки data-workflow-row="tasks-attention"');
  const activeText = textOf(active).replace(/\s+/g, ' ');
  const attentionText = textOf(attention).replace(/\s+/g, ' ');
  assert.match(activeText, /в работе:/u, 'строка активных задач: ' + activeText);
  assert.match(activeText, /0269/u, 'нет 0269: ' + activeText);
  assert.match(activeText, /0270/u, 'нет 0270: ' + activeText);
  assert.match(activeText, /0271/u, 'нет 0271: ' + activeText);
  assert.ok(!/0272/u.test(activeText), 'четвёртая задача не должна попасть в строку: ' + activeText);
  assert.match(activeText, /и ещё 1/u, 'нет «и ещё 1»: ' + activeText);
  assert.match(activeText, /Красный прогон/u, 'нет подписи стадии: ' + activeText);
  assert.match(attentionText, /замечания:/iu, 'строка замечаний: ' + attentionText);
  assert.match(attentionText, /0268/u, 'нет 0268: ' + attentionText);
  assert.match(attentionText, /Замечания/u, 'нет подписи замечаний: ' + attentionText);
  assert.match(text, /в работе 4/u, 'строка счётчиков должна остаться: ' + text.slice(0, 240));
  const taskCalls = calls.filter((c) => c.startsWith('/workflow/api/tasks'));
  assert.equal(taskCalls.length, 1, 'запросов задач должно быть ровно 1: ' + calls.join(','));
  for (const c of calls) {
    assert.ok(
      c === '/workflow/api/status' || c.startsWith('/workflow/api/status?root=')
        || c.startsWith('/workflow/api/tasks?root='),
      'неожиданный сетевой запрос секции: ' + c,
    );
  }
  console.log('SECTION-ENRICH OK: активные задачи и замечания нарисованы, лишних запросов нет');
} catch (error) {
  console.error('SECTION-ENRICH FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
