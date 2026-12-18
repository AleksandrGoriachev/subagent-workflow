/* 0267: секция Workflow в панели сессии DSH 0.3.0 (conversation.session.panel.section). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeReact, loadBundle, mountAll, elements, textOf, delay } from './client.harness.mjs';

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

function fakePanelFetch() {
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url, 'http://localhost');
    calls.push(u.pathname + u.search);
    let payload = {};
    if (u.pathname === '/workflow/api/status') {
      payload = u.searchParams.has('root') ? STATUS : { roots: STATUS.roots };
    } else if (u.pathname === '/workflow/api/tasks') {
      payload = TASKS;
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
  };
  return calls;
}

function sectionProps(directory, colorScheme = 'dark') {
  return {
    sessionId: 's1',
    useProjection: (name) => (name === 'workingDirectory' ? directory : undefined),
    useSessions: (selector) => selector({ byId: { s1: { cwd: directory } } }),
    useTheme: (selector) => selector({ active: { colorScheme } }),
    useMediaQuery: () => false,
    presentation: 'docked',
    dismissOverlay() {},
  };
}

async function sectionRegistration() {
  const hooks = makeReact();
  const plugin = await loadBundle(hooks.React);
  const slots = mountAll(plugin);
  return {
    hooks,
    plugin,
    slots,
    section: slots.find((slot) => slot.options.name === 'conversation.session.panel.section'),
  };
}

test('секция Workflow зарегистрирована, inject содержит slots/uiResponsive/theme', async () => {
  const { plugin, slots, section } = await sectionRegistration();
  assert.ok(plugin.inject.includes('slots'), 'inject slots');
  assert.ok(plugin.inject.includes('uiResponsive'), 'inject uiResponsive');
  assert.ok(plugin.inject.includes('theme'), 'inject theme');
  assert.ok(section, 'секция conversation.session.panel.section');
  assert.equal(section.options.id, 'workflow');
  assert.equal(typeof section.options.label, 'function');
  assert.equal(section.options.label(), 'Workflow');
  assert.equal(typeof section.options.order, 'number');
  assert.ok(Number.isFinite(section.options.order), 'order числовой');
  assert.equal(typeof section.component, 'function');
  assert.ok(slots.some((slot) => slot.options.name === 'conversation.view'), 'вид conversation.view остаётся');
});

test('секция Workflow рисует корень, движок, сторожа и задачи по данным API', async () => {
  const { hooks, section } = await sectionRegistration();
  assert.ok(section);
  const calls = fakePanelFetch();
  const props = sectionProps(ROOT, 'dark');
  hooks.render(() => section.component(props));
  hooks.drain();
  await delay(30);
  const tree = hooks.render(() => section.component(props));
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
  assert.ok(calls.some((c) => c.startsWith('/workflow/api/status?root=')), 'status по корню сессии');
  assert.ok(calls.some((c) => c.startsWith('/workflow/api/tasks?root=')), 'tasks по корню сессии');
});

test('вне корней панели секция возвращает null и не шлёт чужих запросов', async () => {
  const { hooks, section } = await sectionRegistration();
  assert.ok(section);
  const calls = fakePanelFetch();
  const props = sectionProps('/tmp/workflow-outside', 'light');
  const first = hooks.render(() => section.component(props));
  assert.equal(first, null, 'до данных секция пуста');
  hooks.drain();
  await delay(30);
  const tree = hooks.render(() => section.component(props));
  assert.equal(tree, null, 'вне корней секция возвращает null');
  assert.ok(!calls.some((c) => c.includes('/api/tasks')), 'нет запроса задач вне корней');
  assert.ok(!calls.some((c) => c.includes('?root=')), 'нет чужих запросов с root: ' + calls.join(','));
  assert.ok(calls.some((c) => c === '/workflow/api/status'), 'список корней прочитан без root');
});
