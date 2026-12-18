/* 0270: группа настроек Workflow в General Settings и предпочтения консоли. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeReact, loadBundle, mountAll, mount, fakeWorkspace, elements, textOf, delay,
} from './client.harness.mjs';

const ROOT = '/home/example/default-workspace';
const PREFS_KEY = 'dsh-workflow-console.prefs.v1';
const STATUS = {
  plugin: { name: 'dsh-workflow-console', version: '0.9.43' },
  roots: [{ path: ROOT, exists: true }],
  root: ROOT,
  engine: { installed: true, version: '2.8.24', mode: 'local' },
  guard: { policy: 'fail', guardStatus: { registered: true }, registration: { preExecute: true, postExecute: true } },
  repo: { configLoaded: true, compat: null, packageVersion: '2.8.24', specVersion: '2.8.24' },
  config: {},
};
const TASKS = {
  counts: { incomplete: 0, contract: 1, attack: 0, lock: 0, red: 1, green: 0, accepted: 1, remarks: 1 },
  tasksDir: 'docs/tasks',
  config: { policy: { attack: 'off' } },
  skipped: [],
  tasks: [
    { id: '0268', title: 'Обмен письмами', stage: 'remarks', artifacts: {}, flags: [] },
    { id: '0269', title: 'Секция панели', stage: 'red', artifacts: {}, flags: [] },
    { id: '0001', title: 'Старая задача', stage: 'accepted', artifacts: {}, flags: [], redProven: true },
    { id: '0002', title: 'Контракт задачи', stage: 'contract', artifacts: {}, flags: [] },
  ],
};

function fakeFetch() {
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url, 'http://localhost');
    calls.push(u.pathname + u.search);
    let payload = {};
    if (u.pathname === '/workflow/api/status') {
      payload = u.searchParams.has('root') ? STATUS : { roots: STATUS.roots, plugin: STATUS.plugin };
    } else if (u.pathname === '/workflow/api/tasks') {
      payload = TASKS;
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
  };
  return calls;
}

function installStorage(initial = {}) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'localStorage');
  const previous = globalThis.localStorage;
  const store = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
    clear: () => { store.clear(); },
  };
  return {
    store,
    restore() {
      if (had) globalThis.localStorage = previous;
      else delete globalThis.localStorage;
    },
  };
}

function control(tree, kind) {
  return elements(tree).find((e) => e.props && e.props['data-wf-setting'] === kind);
}

function texts(tree) {
  return textOf(tree).replace(/\s+/g, ' ');
}

async function mountGroup() {
  const hooks = makeReact();
  const plugin = await loadBundle(hooks.React);
  const slots = mountAll(plugin);
  const group = slots.find((slot) => slot.options.name === 'settings.general.group');
  assert.ok(group, 'группа settings.general.group зарегистрирована');
  return { hooks, slots, group, tree: hooks.render(() => group.component({})) };
}

async function mountView() {
  const hooks = makeReact();
  const plugin = await loadBundle(hooks.React);
  const slot = mount(plugin, fakeWorkspace(ROOT));
  assert.ok(slot, 'вид conversation.view зарегистрирован');
  hooks.render(slot.component);
  hooks.drain();
  await delay(80);
  return { hooks, slot, tree: hooks.render(slot.component) };
}

test('группа Workflow зарегистрирована в settings.general.group (0270)', async () => {
  const { group } = await mountGroup();
  assert.equal(group.options.id, 'workflow');
  assert.equal(typeof group.options.label, 'function');
  assert.equal(group.options.label(), 'Workflow');
  assert.equal(typeof group.options.order, 'number');
  assert.ok(Number.isFinite(group.options.order), 'order числовой');
  assert.equal(group.options.order, 70);
  assert.equal(typeof group.component, 'function');
});

test('группа Workflow рисует контролы и пишет prefs (0270)', async () => {
  const storage = installStorage();
  try {
    const { hooks, group, tree } = await mountGroup();
    assert.ok(elements(tree).some((e) => e.props && e.props['data-wf-settings'] !== undefined), 'нет data-wf-settings');
    assert.ok(control(tree, 'startTab'), 'нет startTab');
    assert.ok(control(tree, 'showEmpty'), 'нет showEmpty');
    assert.ok(control(tree, 'panelSection'), 'нет panelSection');
    assert.equal(control(tree, 'startTab').props.value, 'board', 'startTab по умолчанию board');
    assert.equal(control(tree, 'showEmpty').props.checked, false, 'showEmpty по умолчанию false');
    assert.equal(control(tree, 'panelSection').props.checked, true, 'panelSection по умолчанию true');
    assert.match(texts(tree), /cordis\.patch\.yml/u, 'подсказка про cordis.patch.yml');

    control(tree, 'startTab').props.onChange({ target: { value: 'overview' } });
    let next = hooks.render(() => group.component({}));
    assert.equal(JSON.parse(storage.store.get(PREFS_KEY)).startTab, 'overview', 'startTab записан');
    assert.equal(control(next, 'startTab').props.value, 'overview', 'контрол обновился');

    control(next, 'showEmpty').props.onChange({ target: { checked: true } });
    next = hooks.render(() => group.component({}));
    assert.equal(JSON.parse(storage.store.get(PREFS_KEY)).showEmpty, true, 'showEmpty записан');
    assert.equal(control(next, 'showEmpty').props.checked, true, 'чекбокс обновился');

    control(next, 'panelSection').props.onChange({ target: { checked: false } });
    next = hooks.render(() => group.component({}));
    assert.equal(JSON.parse(storage.store.get(PREFS_KEY)).panelSection, false, 'panelSection записан');
    assert.equal(control(next, 'panelSection').props.checked, false, 'чекбокс обновился');
  } finally {
    storage.restore();
  }
  assert.equal(globalThis.localStorage, undefined, 'подмена localStorage убрана');
});

test('panelSection=false скрывает секцию и не шлёт запросов (0270)', async () => {
  const storage = installStorage({ [PREFS_KEY]: JSON.stringify({ startTab: 'board', showEmpty: false, panelSection: false }) });
  try {
    const hooks = makeReact();
    const plugin = await loadBundle(hooks.React);
    const slots = mountAll(plugin);
    const section = slots.find((slot) => slot.options.name === 'conversation.session.panel.section');
    assert.ok(section, 'секция панели зарегистрирована');
    const calls = fakeFetch();
    const props = {
      sessionId: 's1',
      useProjection: (name) => (name === 'workingDirectory' ? ROOT : undefined),
      useSessions: (selector) => selector({ byId: { s1: { cwd: ROOT } } }),
      useTheme: (selector) => selector({ active: { colorScheme: 'dark' } }),
      useMediaQuery: () => false,
      presentation: 'docked',
      dismissOverlay() {},
    };
    hooks.render(() => section.component(props));
    hooks.drain();
    await delay(30);
    const tree = hooks.render(() => section.component(props));
    assert.equal(tree, null, 'секция возвращает null');
    assert.equal(calls.length, 0, 'секция не ходит в сеть: ' + calls.join(','));
  } finally {
    storage.restore();
  }
});

test('startTab=overview открывает «Обзор» после загрузки (0270)', async () => {
  const storage = installStorage({ [PREFS_KEY]: JSON.stringify({ startTab: 'overview', showEmpty: false, panelSection: true }) });
  try {
    fakeFetch();
    const { tree } = await mountView();
    const text = texts(tree);
    assert.match(text, /Карточки задач/u, 'открыт «Обзор»');
    assert.ok(!text.includes('Доска задач'), 'доска не рисуется при startTab=overview');
  } finally {
    storage.restore();
  }
});

test('showEmpty=true из prefs показывает пустые стадии, чекбокс читает prefs (0270)', async () => {
  const storage = installStorage({ [PREFS_KEY]: JSON.stringify({ startTab: 'board', showEmpty: true, panelSection: true }) });
  try {
    fakeFetch();
    const { tree } = await mountView();
    const text = texts(tree);
    assert.match(text, /Доска задач/u, 'стартовая вкладка board');
    const label = elements(tree).find((e) => e.type === 'label' && textOf(e).includes('Показывать пустые стадии'));
    assert.ok(label, 'чекбокс пустых стадий');
    const input = elements(label).find((e) => e.type === 'input' && e.props && e.props.type === 'checkbox');
    assert.ok(input, 'input чекбокса');
    assert.equal(input.props.checked, true, 'showEmpty=true применён');
    assert.match(text, /нет задач в этой стадии/u, 'пустые стадии видны');
  } finally {
    storage.restore();
  }
});

test('чекбокс пустых стадий в виде пишет showEmpty в prefs (0270)', async () => {
  const storage = installStorage();
  try {
    fakeFetch();
    const { hooks, slot, tree } = await mountView();
    const label = elements(tree).find((e) => e.type === 'label' && textOf(e).includes('Показывать пустые стадии'));
    assert.ok(label, 'чекбокс пустых стадий');
    const input = elements(label).find((e) => e.type === 'input' && e.props && e.props.type === 'checkbox');
    assert.equal(input.props.checked, false, 'по умолчанию пустые стадии скрыты');
    input.props.onChange({ target: { checked: true } });
    const next = hooks.render(slot.component);
    assert.equal(JSON.parse(storage.store.get(PREFS_KEY)).showEmpty, true, 'showEmpty записан в prefs');
    assert.match(texts(next), /нет задач в этой стадии/u, 'пустые стадии появились');
  } finally {
    storage.restore();
  }
  assert.equal(globalThis.localStorage, undefined, 'подмена localStorage убрана');
});

test('битый JSON в prefs даёт значения по умолчанию (0270)', async () => {
  const storage = installStorage({ [PREFS_KEY]: '{не json' });
  try {
    fakeFetch();
    const { tree } = await mountView();
    const text = texts(tree);
    assert.match(text, /Доска задач/u, 'умолчание startTab=board');
    const label = elements(tree).find((e) => e.type === 'label' && textOf(e).includes('Показывать пустые стадии'));
    const input = elements(label).find((e) => e.type === 'input' && e.props && e.props.type === 'checkbox');
    assert.equal(input.props.checked, false, 'умолчание showEmpty=false');
  } finally {
    storage.restore();
  }
});
