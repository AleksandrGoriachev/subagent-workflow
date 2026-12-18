/** 0270 C4: группа настроек Workflow в settings.general.group, запись prefs и её влияние на секцию/вид. */
import assert from 'node:assert/strict';
import { makeReact, loadClient, applyPlugin, textOf, elements, delay } from './_harness.mjs';

const ROOT = '/home/example/default-workspace';
const PREFS_KEY = 'dsh-workflow-console.prefs.v1';
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: (key) => { store.delete(key); },
  clear: () => { store.clear(); },
};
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
const calls = [];
globalThis.fetch = async (url) => {
  const u = new URL(url, 'http://localhost');
  calls.push(u.pathname + u.search);
  let payload = {};
  if (u.pathname === '/workflow/api/status') payload = u.searchParams.has('root') ? STATUS : { roots: STATUS.roots, plugin: STATUS.plugin };
  else if (u.pathname === '/workflow/api/tasks') payload = TASKS;
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
};
function fakeWorkspace(path, title = 'fixture-workspace') {
  return {
    mainReference: { sessionId: 's1' },
    sessions: { list: { getSnapshot: () => ({ byId: { s1: { id: 's1', cwd: path, retainedBy: { mainView: 1 } } } }) } },
    workspaces: { list: { getSnapshot: () => ({ items: [{ workspaceId: 'w1', path, title, sessionIds: ['s1'] }] }) } },
  };
}

try {
  const R = makeReact();
  const plugin = await loadClient(R.React);
  const slots = applyPlugin(plugin, fakeWorkspace(ROOT));
  const group = slots.find((s) => s.options.name === 'settings.general.group');
  assert.ok(group, 'группа settings.general.group не зарегистрирована');
  assert.equal(group.options.id, 'workflow', 'id группы должен быть workflow');
  assert.equal(typeof group.options.label, 'function', 'label группы — функция');
  assert.equal(group.options.label(), 'Workflow', 'label группы = Workflow');
  assert.ok(Number.isFinite(group.options.order), 'order группы числовой');
  assert.equal(typeof group.component, 'function', 'компонент группы');

  let tree = R.render(() => group.component({}));
  assert.ok(elements(tree).some((e) => e.props && e.props['data-wf-settings'] !== undefined), 'нет контейнера data-wf-settings');
  const ctrl = (kind) => elements(tree).find((e) => e.props && e.props['data-wf-setting'] === kind);
  assert.ok(ctrl('startTab'), 'нет контрола startTab');
  assert.ok(ctrl('showEmpty'), 'нет контрола showEmpty');
  assert.ok(ctrl('panelSection'), 'нет контрола panelSection');
  assert.equal(ctrl('startTab').props.value, 'board', 'startTab по умолчанию board');
  assert.equal(ctrl('showEmpty').props.checked, false, 'showEmpty по умолчанию false');
  assert.equal(ctrl('panelSection').props.checked, true, 'panelSection по умолчанию true');
  assert.match(textOf(tree), /cordis\.patch\.yml/u, 'подсказка про cordis.patch.yml');

  ctrl('startTab').props.onChange({ target: { value: 'overview' } });
  tree = R.render(() => group.component({}));
  let prefs = JSON.parse(store.get(PREFS_KEY) || '{}');
  assert.equal(prefs.startTab, 'overview', 'startTab не записан в prefs');
  ctrl('showEmpty').props.onChange({ target: { checked: true } });
  tree = R.render(() => group.component({}));
  prefs = JSON.parse(store.get(PREFS_KEY) || '{}');
  assert.equal(prefs.showEmpty, true, 'showEmpty не записан в prefs');
  ctrl('panelSection').props.onChange({ target: { checked: false } });
  tree = R.render(() => group.component({}));
  prefs = JSON.parse(store.get(PREFS_KEY) || '{}');
  assert.equal(prefs.panelSection, false, 'panelSection не записан в prefs');

  /* panelSection=false: секция возвращает null и не ходит в сеть */
  const section = slots.find((s) => s.options.name === 'conversation.session.panel.section');
  assert.ok(section, 'секция панели не зарегистрирована');
  const R2 = makeReact();
  const props = {
    sessionId: 's1',
    useProjection: (name) => (name === 'workingDirectory' ? ROOT : undefined),
    useSessions: (selector) => selector({ byId: { s1: { cwd: ROOT } } }),
    useTheme: (selector) => selector({ active: { colorScheme: 'dark' } }),
    useMediaQuery: () => false,
    presentation: 'docked',
    dismissOverlay() {},
  };
  const callsBefore = calls.length;
  R2.render(() => section.component(props));
  R2.drain();
  await delay(40);
  const hidden = R2.render(() => section.component(props));
  assert.equal(hidden, null, 'выключенная секция должна возвращать null');
  assert.equal(calls.length, callsBefore, 'выключенная секция не должна ходить в сеть: ' + calls.slice(callsBefore).join(','));

  const setPrefs = (value) => store.set(PREFS_KEY, JSON.stringify(value));
  const view = slots.find((s) => s.options.name === 'conversation.view');
  assert.ok(view, 'вид conversation.view не зарегистрирован');
  const mountView = async (value) => {
    setPrefs(value);
    const Rv = makeReact();
    Rv.render(view.component);
    Rv.drain();
    await delay(80);
    return { tree: Rv.render(view.component) };
  };

  /* startTab=overview: после загрузки открыт «Обзор», а не «Доска» */
  let mounted = await mountView({ startTab: 'overview', showEmpty: false, panelSection: true });
  let viewText = textOf(mounted.tree).replace(/\s+/g, ' ');
  assert.match(viewText, /Карточки задач/u, 'startTab=overview не открыл «Обзор»');
  assert.ok(!viewText.includes('Доска задач'), 'startTab=overview всё ещё рисует доску: ' + viewText.slice(0, 300));

  /* showEmpty=true читается из prefs: пустые стадии видны */
  mounted = await mountView({ startTab: 'board', showEmpty: true, panelSection: true });
  viewText = textOf(mounted.tree).replace(/\s+/g, ' ');
  assert.match(viewText, /Доска задач/u, 'стартовая вкладка board не открыла доску');
  const emptyLabel = elements(mounted.tree).find((e) => e.type === 'label' && textOf(e).includes('Показывать пустые стадии'));
  assert.ok(emptyLabel, 'нет чекбокса «Показывать пустые стадии»');
  const emptyInput = elements(emptyLabel).find((e) => e.type === 'input' && e.props && e.props.type === 'checkbox');
  assert.ok(emptyInput, 'нет input чекбокса пустых стадий');
  assert.equal(emptyInput.props.checked, true, 'showEmpty=true не применён к чекбоксу');
  assert.match(viewText, /нет задач в этой стадии/u, 'showEmpty=true не показал пустые стадии');
  console.log('SETTINGS-0270 OK: группа Workflow и prefs работают, секция/старт/пустые стадии следуют предпочтениям');
} catch (error) {
  console.error('SETTINGS-0270 FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
