/** 0267 C6: адаптивность — useMediaQuery, data-wf-narrow 1/0, перенос вкладок, маркеры сборки. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeReact, loadClient, applyPlugin, elements, textOf } from './_harness.mjs';

const PKG = new URL('../../../../', import.meta.url);
const built = fs.readFileSync(new URL('plugin/lib/client.js', PKG), 'utf8');
const R = makeReact();
const plugin = await loadClient(R.React);
let slots;
try {
  slots = applyPlugin(plugin);
} catch (error) {
  console.error('RESPONSIVE FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
const view = slots.find((s) => s.options.name === 'conversation.view');
if (!view) {
  console.error('RESPONSIVE FAIL: вид conversation.view не зарегистрирован');
  process.exit(1);
}
function tabsWrap(tree) {
  const tabs = elements(tree).find((e) => e.type === 'div'
    && Array.isArray(e.children)
    && e.children.some((c) => c && c.type === 'button' && textOf(c).includes('Доска')));
  return tabs && tabs.props && tabs.props.style ? tabs.props.style.flexWrap : undefined;
}
try {
  const narrowProps = { useMediaQuery: (query) => /max-width/u.test(String(query)) };
  const wideProps = { useMediaQuery: () => false };
  const narrowTree = R.render(() => view.component(narrowProps));
  const narrowRoot = elements(narrowTree).find((e) => e.props && e.props['data-wf-view'] === 'workflow');
  assert.ok(narrowRoot, 'корень вида с data-wf-view');
  assert.equal(narrowRoot.props['data-wf-narrow'], '1', 'узкий экран → data-wf-narrow=1');
  assert.equal(tabsWrap(narrowTree), 'wrap', 'вкладки переносятся на узком экране');
  const wideTree = R.render(() => view.component(wideProps));
  const wideRoot = elements(wideTree).find((e) => e.props && e.props['data-wf-view'] === 'workflow');
  assert.ok(wideRoot, 'корень вида (широкий)');
  assert.equal(wideRoot.props['data-wf-narrow'], '0', 'широкий экран → data-wf-narrow=0');
  assert.notEqual(tabsWrap(wideTree), 'wrap', 'на широком экране вкладки не переносятся');
  for (const marker of ['S.boardNarrow', 'S.columnNarrow', 'S.tableWrap', 'data-wf-board', 'data-wf-view']) {
    assert.ok(built.includes(marker), 'в сборке нет маркера ' + marker);
  }
  console.log('RESPONSIVE OK: data-wf-narrow 1/0, вкладки переносятся, маркеры доски/таблиц в сборке');
} catch (error) {
  console.error('RESPONSIVE FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
