/** 0272 C1: в группе настроек Workflow нет дублирующего внутреннего заголовка «Workflow» (страница рисует свой). */
import assert from 'node:assert/strict';
import { makeReact, loadClient, applyPlugin, textOf, elements } from './_harness.mjs';

try {
  const R = makeReact();
  const plugin = await loadClient(R.React);
  const slots = applyPlugin(plugin);
  const group = slots.find((s) => s.options.name === 'settings.general.group');
  assert.ok(group, 'группа settings.general.group не зарегистрирована');
  assert.equal(group.options.id, 'workflow');
  const tree = R.render(() => group.component({}));
  const headings = elements(tree).filter((e) => /^h[1-6]$/u.test(String(e.type))
    && textOf(e).replace(/\s+/g, ' ').trim() === 'Workflow');
  assert.equal(headings.length, 0, 'внутри группы остался дублирующий заголовок h* «Workflow»');
  const controls = elements(tree).filter((e) => e.props && e.props['data-wf-setting'] !== undefined);
  assert.equal(controls.length, 3, 'ожидались три контрола data-wf-setting, найдено ' + controls.length);
  assert.match(textOf(tree), /Стартовая вкладка консоли/u, 'контрол стартовой вкладки пропал');
  console.log('SETTINGS-HEADING OK: дублирующего заголовка нет, контролы на месте');
} catch (error) {
  console.error('SETTINGS-HEADING FAIL: ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
