/*
 * 0282 (2.8.32 / панель 0.9.47): bump панели должен разрешать авто-обновление
 * профиля 0.9.46 на релизный ассет 0.9.47.
 *
 * Проверяем без реального профиля: берём копию текущего plugin/lib,
 * фиксируем в копии PLUGIN_VERSION=0.9.46 (как у установленной старой панели),
 * поднимаем минимальный фикстурный профиль 0.9.46 и локальный tarball 0.9.47.
 * Маршрут POST /workflow/api/plugin-update должен ответить 200 (а не
 * plugin-up-to-date), потому что compareVersions(0.9.47, 0.9.46) > 0.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareVersions } from '../lib/deploy.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');

function tarEntry(name, text) {
  const data = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, 'utf8');
  header.write('0000644\0', 100, 8, 'utf8');
  header.write('0000000\0', 108, 8, 'utf8');
  header.write('0000000\0', 116, 8, 'utf8');
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'utf8');
  header.write('00000000000\0', 136, 12, 'utf8');
  header.write('        ', 148, 8, 'utf8');
  header.write('0', 156, 1, 'utf8');
  header.write('ustar\0', 257, 6, 'utf8');
  header.write('00', 263, 2, 'utf8');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'utf8');
  const padding = Buffer.alloc((512 - (data.length % 512)) % 512);
  return Buffer.concat([header, data, padding]);
}

function makeTgz(files) {
  const parts = [];
  for (const [name, text] of Object.entries(files)) parts.push(tarEntry(name, text));
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts));
}

function writeInstalledPlugin(dir, version) {
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-workflow-console', version }) + '\n');
  fs.writeFileSync(path.join(dir, 'lib', 'index.js'), 'export const marker = "old";\n');
}

async function call(handler, url, options = {}) {
  const listeners = { data: [], end: [], error: [] };
  const body = options.body === undefined ? null : JSON.stringify(options.body);
  const request = {
    method: options.method || 'GET',
    url,
    headers: { host: '127.0.0.1', origin: 'http://127.0.0.1', 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' },
    on(event, fn) {
      (listeners[event] = listeners[event] || []).push(fn);
      return request;
    },
  };
  const response = {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[String(key).toLowerCase()] = value; },
    end(value) { this.body = value === undefined ? '' : String(value); this.writableEnded = true; },
  };
  queueMicrotask(() => {
    if (body !== null) for (const fn of listeners.data) fn(Buffer.from(body, 'utf8'));
    for (const fn of listeners.end) fn();
  });
  await handler(request, response);
  let json = null;
  try { json = JSON.parse(response.body); } catch { json = null; }
  return { status: response.statusCode, json };
}

test('панель: релиз 0.9.47 новее профиля 0.9.46 — /api/plugin/update разрешает', async () => {
  assert.ok(compareVersions('0.9.47', '0.9.46') > 0, 'compareVersions(0.9.47, 0.9.46) должен быть > 0');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-panel-bump-'));
  try {
    /*
     * Символический «профиль 0.9.46»: копия текущего plugin/lib с зафиксированной
     * старой версией. Профиль пользователя не читается и не изменяется.
     */
    const oldPanel = path.join(tmp, 'old-panel');
    fs.mkdirSync(oldPanel, { recursive: true });
    fs.cpSync(path.join(PLUGIN, 'lib'), path.join(oldPanel, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(oldPanel, 'package.json'), JSON.stringify({
      name: 'dsh-workflow-console', version: '0.9.46', type: 'module',
    }) + '\n');
    const compatPath = path.join(oldPanel, 'lib', 'compat.js');
    const compat = fs.readFileSync(compatPath, 'utf8').replace(
      /export const PLUGIN_VERSION = '[^']*'/u,
      "export const PLUGIN_VERSION = '0.9.46'",
    );
    fs.writeFileSync(compatPath, compat);

    const parent = path.join(tmp, 'profile');
    const installed = path.join(parent, 'dsh-workflow-console');
    writeInstalledPlugin(installed, '0.9.46');
    const tgzPath = path.join(tmp, 'dsh-workflow-console.tgz');
    fs.writeFileSync(tgzPath, makeTgz({
      'package/package.json': JSON.stringify({ name: 'dsh-workflow-console', version: '0.9.47' }),
      'package/lib/index.js': 'export const marker = "new";\n',
    }));

    const oldApi = await import(pathToFileURL(path.join(oldPanel, 'lib', 'api.js')).href);
    const runtime = oldApi.createWorkflowRuntime(
      { roots: [parent], pluginUpdateFile: tgzPath },
      { pluginRoot: installed },
    );
    const handler = oldApi.createWebHandler(runtime);
    const response = await call(handler, '/workflow/api/plugin-update', {
      method: 'POST',
      body: { confirm: true },
    });
    assert.equal(response.status, 200, JSON.stringify(response.json));
    assert.equal(response.json.ok, true);
    assert.equal(response.json.from, '0.9.46');
    assert.equal(response.json.to, '0.9.47');
    assert.equal(response.json.restartRequired, true);
    assert.match(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'), /0\.9\.47/u);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
