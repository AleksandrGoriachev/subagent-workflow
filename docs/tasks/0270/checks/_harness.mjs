/**
 * 0270: общий стенд проверок клиента 0.9.44 (секция, доска, настройки) — грузит plugin/lib/client.js
 * как классический скрипт через window.__ModuleLoader__, даёт фейковый React
 * с useState/useEffect и монтирует ctx.slots (conversation.view и
 * conversation.session.panel.section).
 */
import assert from 'node:assert/strict';

export const ELEMENT = Symbol.for('react.element');

export function createElement(type, props, ...children) {
  return { $$typeof: ELEMENT, type, props: props || {}, children };
}

export function isValidElement(value) {
  return Boolean(value && value.$$typeof === ELEMENT);
}

export function texts(node, out = []) {
  if (node === null || node === undefined) return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) texts(child, out);
    return out;
  }
  if (node.children) texts(node.children, out);
  return out;
}

export function textOf(node) {
  return texts(node).join(' ');
}

export function elements(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) elements(child, out);
    return out;
  }
  if (node.type) out.push(node);
  if (node.children) elements(node.children, out);
  return out;
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function makeReact() {
  const states = [];
  const effects = [];
  let cursor = 0;
  return {
    states,
    effects,
    React: {
      createElement,
      isValidElement,
      useState(initial) {
        const index = cursor;
        cursor += 1;
        if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
        return [states[index], (next) => {
          states[index] = typeof next === 'function' ? next(states[index]) : next;
        }];
      },
      useEffect(effect) {
        effects.push(effect);
      },
      useCallback(fn) {
        return fn;
      },
      useMemo(fn) {
        return fn();
      },
    },
    render(component) {
      cursor = 0;
      return component();
    },
    drain() {
      for (const effect of effects.splice(0)) effect();
    },
  };
}

export async function loadClient(reactImpl) {
  let registration = null;
  globalThis.window = {
    __ModuleLoader__: {
      load(value) {
        registration = value;
      },
    },
  };
  await import(new URL('../../../../plugin/lib/client.js?v=' + Math.random().toString(36).slice(2), import.meta.url).href);
  assert.ok(registration, 'бандл зарегистрировался в __ModuleLoader__');
  return registration.factory((specifier) => {
    if (specifier === 'react') return reactImpl;
    throw new Error('неожиданный require: ' + specifier);
  });
}

export function applyPlugin(plugin, workspaceService = null) {
  const slots = [];
  plugin.apply({
    get(name) {
      return name === 'uiWorkspace' ? workspaceService : undefined;
    },
    slots: {
      inject(name, callback) {
        assert.ok(
          name === 'conversation.view' || name === 'conversation.session.panel.section' || name === 'settings.general.group',
          'неожиданный слот: ' + name,
        );
        callback();
      },
      register(options, component) {
        slots.push({ options, component });
      },
    },
  });
  return slots;
}
