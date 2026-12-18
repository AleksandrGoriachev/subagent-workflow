/** 0270 C3: поиск и фильтры доски, счётчик показанных, пустой результат, запоминание фильтра. */
import assert from 'node:assert/strict';
import { makeReact, loadClient, applyPlugin, textOf, elements, delay } from './_harness.mjs';

const ROOT = '/home/example/default-workspace';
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
  const slot = applyPlugin(plugin, fakeWorkspace(ROOT)).find((s) => s.options.name === 'conversation.view');
  assert.ok(slot, 'вид conversation.view не зарегистрирован');
  R.render(slot.component);
  R.drain();
  await delay(80);
  let tree = R.render(slot.component);
  let text = textOf(tree).replace(/\s+/g, ' ');
  for (const title of ['Обмен письмами', 'Секция панели', 'Старая задача', 'Контракт задачи']) {
    assert.ok(text.includes(title), 'до фильтрации нет задачи «' + title + '»');
  }
  const search = elements(tree).find((e) => e.type === 'input' && e.props && e.props['data-wf-board-search'] !== undefined);
  assert.ok(search, 'не найдено поле поиска data-wf-board-search');
  const filter = (value) => elements(tree).find((e) => e.type === 'button' && e.props && e.props['data-wf-filter'] === value);
  const shown = () => {
    const el = elements(tree).find((e) => e.props && e.props['data-wf-board-shown'] !== undefined);
    return el ? textOf(el) : '';
  };
  assert.match(shown(), /показано 4 из 4/u, 'счётчик показанных до фильтра: ' + shown());

  /* поиск по id */
  search.props.onChange({ target: { value: '0269' } });
  tree = R.render(slot.component);
  text = textOf(tree).replace(/\s+/g, ' ');
  assert.ok(text.includes('Секция панели'), 'поиск по id не нашёл задачу');
  assert.ok(!text.includes('Обмен письмами') && !text.includes('Старая задача') && !text.includes('Контракт задачи'), 'поиск не отфильтровал чужие задачи');
  assert.match(shown(), /показано 1 из 4/u, 'счётчик показанных после поиска: ' + shown());
  assert.equal(calls.length, 3, 'поиск не должен ходить в сеть: ' + calls.join(','));

  /* поиск по теме */
  elements(tree).find((e) => e.type === 'input' && e.props && e.props['data-wf-board-search'] !== undefined).props.onChange({ target: { value: 'контракт' } });
  tree = R.render(slot.component);
  text = textOf(tree).replace(/\s+/g, ' ');
  assert.ok(text.includes('Контракт задачи') && !text.includes('Секция панели'), 'поиск по теме не сработал');
  elements(tree).find((e) => e.type === 'input' && e.props && e.props['data-wf-board-search'] !== undefined).props.onChange({ target: { value: '' } });

  /* фильтр «в работе» */
  tree = R.render(slot.component);
  filter('working') && filter('working').props.onClick();
  tree = R.render(slot.component);
  text = textOf(tree).replace(/\s+/g, ' ');
  assert.ok(text.includes('Секция панели') && text.includes('Контракт задачи'), 'фильтр «в работе» потерял задачи');
  assert.ok(!text.includes('Обмен письмами') && !text.includes('Старая задача'), 'фильтр «в работе» не отфильтровал');
  assert.match(shown(), /показано 2 из 4/u, 'счётчик после фильтра «в работе»: ' + shown());
  const saved = String(store.get('dsh-workflow-console.boardFilter.v1') || '');
  assert.ok(saved.includes('working'), 'выбранный фильтр не запомнен: ' + saved);

  /* фильтр «требуют внимания» и «принято» */
  filter('attention') && filter('attention').props.onClick();
  tree = R.render(slot.component);
  text = textOf(tree).replace(/\s+/g, ' ');
  assert.ok(text.includes('Обмен письмами') && !text.includes('Секция панели'), 'фильтр «требуют внимания» не сработал');
  filter('accepted') && filter('accepted').props.onClick();
  tree = R.render(slot.component);
  text = textOf(tree).replace(/\s+/g, ' ');
  assert.ok(text.includes('Старая задача') && !text.includes('Обмен письмами'), 'фильтр «принято» не сработал');
  filter('all') && filter('all').props.onClick();
  tree = R.render(slot.component);
  text = textOf(tree).replace(/\s+/g, ' ');
  assert.ok(text.includes('Обмен письмами') && text.includes('Секция панели') && text.includes('Старая задача') && text.includes('Контракт задачи'), 'фильтр «все» не вернул задачи');

  /* пустой результат */
  filter('attention') && filter('attention').props.onClick();
  tree = R.render(slot.component);
  elements(tree).find((e) => e.type === 'input' && e.props && e.props['data-wf-board-search'] !== undefined).props.onChange({ target: { value: 'нет-такой-задачи' } });
  tree = R.render(slot.component);
  text = textOf(tree).replace(/\s+/g, ' ');
  assert.match(text, /Под фильтр не попала ни одна задача\./u, 'нет сообщения о пустом результате фильтра');
  assert.match(shown(), /показано 0 из 4/u, 'счётчик показанных при пустом результате: ' + shown());
  assert.equal(calls.length, 3, 'фильтрация не должна ходить в сеть: ' + calls.join(','));
  console.log('BOARD-0270 OK: поиск, фильтры, счётчик, пустой результат и запоминание фильтра работают');
} catch (error) {
  console.error('BOARD-0270 FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
