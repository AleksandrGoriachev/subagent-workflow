/* 0270: поиск и фильтры доски, счётчик показанных, запоминание фильтра. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeReact, loadBundle, mount, fakeWorkspace, elements, textOf, delay,
} from './client.harness.mjs';

const ROOT = '/home/example/default-workspace';
const FILTER_KEY = 'dsh-workflow-console.boardFilter.v1';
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
const EMPTY_TASKS = {
  counts: { incomplete: 0, contract: 0, attack: 0, lock: 0, red: 0, green: 0, accepted: 0, remarks: 0 },
  tasksDir: 'docs/tasks',
  config: { policy: { attack: 'off' } },
  skipped: [],
  tasks: [],
};

function fakeFetch(tasks = TASKS) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url, 'http://localhost');
    calls.push(u.pathname + u.search);
    let payload = {};
    if (u.pathname === '/workflow/api/status') {
      payload = u.searchParams.has('root') ? STATUS : { roots: STATUS.roots, plugin: STATUS.plugin };
    } else if (u.pathname === '/workflow/api/tasks') {
      payload = tasks;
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

function searchInput(tree) {
  return elements(tree).find((e) => e.type === 'input' && e.props && e.props['data-wf-board-search'] !== undefined);
}

function filterButton(tree, value) {
  return elements(tree).find((e) => e.type === 'button' && e.props && e.props['data-wf-filter'] === value);
}

function shownText(tree) {
  const el = elements(tree).find((e) => e.props && e.props['data-wf-board-shown'] !== undefined);
  return el ? textOf(el) : '';
}

function boardText(tree) {
  return textOf(tree).replace(/\s+/g, ' ');
}

test('доска: поиск по id и теме, счётчик показанных, без сети (0270)', async () => {
  const storage = installStorage();
  try {
    const calls = fakeFetch();
    const { hooks, slot, tree } = await mountView();
    for (const title of ['Обмен письмами', 'Секция панели', 'Старая задача', 'Контракт задачи']) {
      assert.ok(boardText(tree).includes(title), 'до фильтрации нет задачи «' + title + '»');
    }
    assert.match(shownText(tree), /показано 4 из 4/u, shownText(tree));
    assert.equal(calls.length, 3, 'загрузка вида: ' + calls.join(','));

    searchInput(tree).props.onChange({ target: { value: '0269' } });
    let next = hooks.render(slot.component);
    assert.ok(boardText(next).includes('Секция панели'), 'поиск по id');
    assert.ok(!boardText(next).includes('Обмен письмами'), 'поиск по id отсекает чужие задачи');
    assert.match(shownText(next), /показано 1 из 4/u, shownText(next));

    searchInput(next).props.onChange({ target: { value: 'контракт' } });
    next = hooks.render(slot.component);
    assert.ok(boardText(next).includes('Контракт задачи'), 'поиск по теме (регистр не важен)');
    assert.ok(!boardText(next).includes('Секция панели'), 'поиск по теме отсекает чужие задачи');

    searchInput(next).props.onChange({ target: { value: '' } });
    next = hooks.render(slot.component);
    assert.match(shownText(next), /показано 4 из 4/u, shownText(next));
    assert.equal(calls.length, 3, 'поиск не ходит в сеть: ' + calls.join(','));
  } finally {
    storage.restore();
  }
  assert.equal(globalThis.localStorage, undefined, 'подмена localStorage убрана');
});

test('доска: фильтры working/attention/accepted/all и запоминание выбора (0270)', async () => {
  const storage = installStorage();
  try {
    const calls = fakeFetch();
    const { hooks, slot, tree } = await mountView();

    filterButton(tree, 'working').props.onClick();
    let next = hooks.render(slot.component);
    let text = boardText(next);
    assert.ok(text.includes('Секция панели') && text.includes('Контракт задачи'), 'фильтр «в работе» потерял задачи');
    assert.ok(!text.includes('Обмен письмами') && !text.includes('Старая задача'), 'фильтр «в работе» не отфильтровал');
    assert.match(shownText(next), /показано 2 из 4/u, shownText(next));
    assert.equal(storage.store.get(FILTER_KEY), 'working', 'фильтр записан в localStorage');

    filterButton(next, 'attention').props.onClick();
    next = hooks.render(slot.component);
    text = boardText(next);
    assert.ok(text.includes('Обмен письмами') && !text.includes('Секция панели'), 'фильтр «требуют внимания»');
    assert.match(shownText(next), /показано 1 из 4/u, shownText(next));

    filterButton(next, 'accepted').props.onClick();
    next = hooks.render(slot.component);
    text = boardText(next);
    assert.ok(text.includes('Старая задача') && !text.includes('Обмен письмами'), 'фильтр «принято»');

    filterButton(next, 'all').props.onClick();
    next = hooks.render(slot.component);
    text = boardText(next);
    assert.ok(text.includes('Обмен письмами') && text.includes('Секция панели'), 'фильтр «все» вернул задачи');
    assert.equal(storage.store.get(FILTER_KEY), 'all', 'значение фильтра обновлено');
    assert.equal(calls.length, 3, 'фильтрация не ходит в сеть: ' + calls.join(','));
  } finally {
    storage.restore();
  }
});

test('доска: пустой результат фильтра показывает сообщение и оставляет контролы (0270)', async () => {
  const storage = installStorage();
  try {
    const calls = fakeFetch();
    const { hooks, slot, tree } = await mountView();
    filterButton(tree, 'attention').props.onClick();
    let next = hooks.render(slot.component);
    searchInput(next).props.onChange({ target: { value: 'нет-такой-задачи' } });
    next = hooks.render(slot.component);
    const text = boardText(next);
    assert.match(text, /Под фильтр не попала ни одна задача\./u, 'нет сообщения о пустом результате');
    assert.ok(!text.includes('Обмен письмами'), 'пустой результат не должен рисовать задачи');
    assert.match(shownText(next), /показано 0 из 4/u, shownText(next));
    assert.ok(searchInput(next), 'поле поиска остаётся на экране');
    assert.ok(filterButton(next, 'all'), 'кнопки фильтров остаются на экране');
    assert.equal(calls.length, 3, 'пустой результат фильтра не ходит в сеть');
  } finally {
    storage.restore();
  }
});

test('доска: выбранный фильтр читается при новом монтировании (0270)', async () => {
  const storage = installStorage();
  try {
    fakeFetch();
    const first = await mountView();
    filterButton(first.tree, 'attention').props.onClick();
    first.hooks.render(first.slot.component);
    assert.equal(storage.store.get(FILTER_KEY), 'attention', 'фильтр сохранён');

    const second = await mountView();
    assert.match(shownText(second.tree), /показано 1 из 4/u, 'новое монтирование прочитало фильтр');
    assert.ok(boardText(second.tree).includes('Обмен письмами'), 'видна задача из сохранённого фильтра');
    assert.ok(!boardText(second.tree).includes('Секция панели'), 'остальные задачи скрыты сохранённым фильтром');
  } finally {
    storage.restore();
  }
});

test('доска: ноль задач — прежнее сообщение, счётчик и контролы (0270)', async () => {
  const storage = installStorage();
  try {
    fakeFetch(EMPTY_TASKS);
    const { tree } = await mountView();
    const text = boardText(tree);
    assert.match(text, /В этом репозитории нет задач workflow\./u, 'прежнее сообщение о пустом репозитории');
    assert.ok(!text.includes('Под фильтр не попала ни одна задача.'), 'пустой фильтр не подменяет сообщение о репозитории');
    assert.match(shownText(tree), /показано 0 из 0/u, shownText(tree));
    assert.ok(searchInput(tree), 'контролы остаются при нуле задач');
  } finally {
    storage.restore();
  }
});

test('доска: недопустимый или недоступный localStorage даёт умолчания (0270)', async () => {
  const storage = installStorage({ [FILTER_KEY]: 'мусор' });
  try {
    fakeFetch();
    const { tree } = await mountView();
    assert.match(shownText(tree), /показано 4 из 4/u, 'недопустимый фильтр → all');
  } finally {
    storage.restore();
  }

  const broken = installStorage();
  try {
    globalThis.localStorage.getItem = () => { throw new Error('storage unavailable'); };
    globalThis.localStorage.setItem = () => { throw new Error('storage unavailable'); };
    fakeFetch();
    const { hooks, slot, tree } = await mountView();
    assert.match(shownText(tree), /показано 4 из 4/u, 'недоступное хранилище → all');
    filterButton(tree, 'working').props.onClick();
    const next = hooks.render(slot.component);
    assert.match(shownText(next), /показано 2 из 4/u, 'фильтр работает и без хранилища');
  } finally {
    broken.restore();
  }
});
