/*
 * 0280 (2.8.32): update-guard не должен считать незавершёнными задачи,
 * которые в docs/tasks/REGISTRY.json уже terminal: cancelled/absorbed, а также
 * superseded/closed. Регрессия: в structure 54 исторические задачи (52 cancelled,
 * 2 absorbed) блокировали обновление, потому что tasksInProgress читал только
 * acceptance.json и closure.json.
 *
 * Здесь же фиксируется:
 *  - closure.status=cancelled terminal;
 *  - при отсутствии REGISTRY.json поведение прежнее;
 *  - активная/open-задача по-прежнему блокирует;
 *  - битый REGISTRY.json не ломает проверку (fallback к старому поведению),
 *    а мусорные записи внутри массива игнорируются поштучно.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tasksInProgress } from '../lib/deploy.js';

const FAIL = 'UPDATE-GUARD-REGISTRY FAIL: ';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-update-registry-'));
  fs.mkdirSync(path.join(root, 'docs', 'tasks'), { recursive: true });
  return root;
}

function addTask(root, id, extras = {}) {
  const dir = path.join(root, 'docs', 'tasks', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'task.md'), '# Задание ' + id + '\n');
  if (extras.acceptance) {
    fs.writeFileSync(path.join(dir, 'acceptance.json'), JSON.stringify(extras.acceptance, null, 2) + '\n');
  }
  if (extras.closure) {
    fs.writeFileSync(path.join(dir, 'closure.json'), JSON.stringify(extras.closure, null, 2) + '\n');
  }
  return dir;
}

function writeRegistry(root, tasks) {
  fs.writeFileSync(
    path.join(root, 'docs', 'tasks', 'REGISTRY.json'),
    JSON.stringify({ version: 1, tasks }, null, 2) + '\n',
  );
}

function writeRawRegistry(root, text) {
  fs.writeFileSync(path.join(root, 'docs', 'tasks', 'REGISTRY.json'), text);
}

function cleanup(root) {
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* временный каталог */ }
}

test('update-guard REGISTRY: cancelled и absorbed без closure не блокируют', () => {
  const root = fixture();
  try {
    addTask(root, '0353');
    addTask(root, '0806');
    writeRegistry(root, [
      { id: '0353', subject: 'отменена', status: 'cancelled', at: '2026-12-29' },
      { id: '0806', subject: 'поглощена', status: 'absorbed', at: '2026-12-29' },
    ]);
    assert.deepEqual(tasksInProgress(root), [], FAIL + 'cancelled/absorbed без closure остались в списке блокировки');
  } finally {
    cleanup(root);
  }
});

test('update-guard REGISTRY: superseded и closed считаются terminal', () => {
  const root = fixture();
  try {
    addTask(root, '0700');
    addTask(root, '0701');
    writeRegistry(root, [
      { id: '0700', subject: 'заменена', status: 'superseded', at: '2026-12-29' },
      { id: '0701', subject: 'закрыта', status: 'closed', at: '2026-12-29' },
    ]);
    assert.deepEqual(tasksInProgress(root), [], FAIL + 'superseded/closed не распознаны как terminal');
  } finally {
    cleanup(root);
  }
});

test('update-guard: closure.status=cancelled не блокирует', () => {
  const root = fixture();
  try {
    addTask(root, '0513', { closure: { status: 'cancelled' } });
    assert.deepEqual(tasksInProgress(root), [], FAIL + 'closure.status=cancelled не признан terminal');
  } finally {
    cleanup(root);
  }
});

test('update-guard: активная open-задача по-прежнему блокирует', () => {
  const root = fixture();
  try {
    addTask(root, '0100');
    addTask(root, '0101');
    writeRegistry(root, [
      { id: '0100', subject: 'открыта', status: 'open', at: '2026-12-29' },
      { id: '0101', subject: 'в процессе', status: 'in_progress', at: '2026-12-29' },
    ]);
    assert.deepEqual(tasksInProgress(root), ['0100', '0101'], FAIL + 'open-задача перестала блокировать обновление');
  } finally {
    cleanup(root);
  }
});

test('update-guard: без REGISTRY.json — прежнее поведение', () => {
  const root = fixture();
  try {
    addTask(root, '0001');
    addTask(root, '0002', { closure: { status: 'closed' } });
    addTask(root, '0003', { acceptance: { status: 'accepted' } });
    assert.deepEqual(tasksInProgress(root), ['0001'], FAIL + 'без REGISTRY.json сломано прежнее определение terminal');
  } finally {
    cleanup(root);
  }
});

test('update-guard REGISTRY: реальный fixture task.md/acceptance/closure', () => {
  const root = fixture();
  try {
    addTask(root, '0010', { acceptance: { status: 'accepted' } });
    addTask(root, '0011', { closure: { status: 'cancelled' } });
    addTask(root, '0012', { closure: { status: 'closed' } });
    addTask(root, '0353');
    writeRegistry(root, [
      { id: '0010', subject: 'принята', status: 'open', at: '2026-12-29' },
      { id: '0011', subject: 'отменена', status: 'cancelled', at: '2026-12-29' },
      { id: '0012', subject: 'закрыта', status: 'superseded', at: '2026-12-29' },
      { id: '0353', subject: 'отменена', status: 'cancelled', at: '2026-12-29' },
    ]);
    assert.deepEqual(tasksInProgress(root), [], FAIL + 'реальный fixture с acceptance/closure/REGISTRY дал ложную блокировку');
  } finally {
    cleanup(root);
  }
});

test('update-guard: битый или неверный REGISTRY не ломает проверку', () => {
  const root = fixture();
  try {
    addTask(root, '0200');
    writeRawRegistry(root, '{ это не json');
    assert.deepEqual(tasksInProgress(root), ['0200'], FAIL + 'битый REGISTRY.json не откатился к старому поведению');
    writeRawRegistry(root, JSON.stringify({ version: 1, tasks: {} }));
    assert.deepEqual(tasksInProgress(root), ['0200'], FAIL + 'REGISTRY с tasks не-массивом не откатился к старому поведению');
  } finally {
    cleanup(root);
  }
});

test('update-guard REGISTRY: мусорные записи игнорируются поштучно', () => {
  const root = fixture();
  try {
    addTask(root, '0300');
    addTask(root, '0301');
    writeRegistry(root, [
      null,
      { id: '0300', subject: 'отменена', status: 'cancelled', at: '2026-12-29' },
      { id: 301, subject: 'кривой id', status: 'cancelled', at: '2026-12-29' },
      { id: '0301', subject: 'открыта', status: 'open', at: '2026-12-29' },
    ]);
    assert.deepEqual(tasksInProgress(root), ['0301'], FAIL + 'валидная terminal-запись потерялась или мусорная сработала');
  } finally {
    cleanup(root);
  }
});
