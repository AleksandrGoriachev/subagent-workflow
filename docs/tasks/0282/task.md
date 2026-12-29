# Задание 0282. 2.8.32 / панель 0.9.47: согласованный bump панели для доставки 0280

<!-- TASK-META
{
  "id": "0282",
  "version": 1,
  "title": "2.8.32 / панель 0.9.47: согласованный bump панели для доставки 0280",
  "risk": "medium",
  "created": "2026-12-29",
  "owner": "архитектор",
  "executor": "subagent:executor",
  "acceptor": "subagent:judge",
  "issuedBy": { "kind": "agent", "session": "session-0e7c632c-2793-4505-aa38-5f8892d938e0", "model": "unknown" },
  "base": "HEAD",
  "criteria": "criteria.json",
  "resultShape": {
    "artifact": "панель 0.9.47 во всех источниках, движок 2.8.32 без изменений; W7 panel-version + route-тест /api/plugin/update",
    "format": "код версий/документы + постоянные проверки",
    "criterion": "C1"
  },
  "allowedPaths": [
    "plugin/lib/compat.js",
    "plugin/package.json",
    "package.json",
    "README.md",
    "spec/SPEC.md",
    "CHANGELOG.md",
    "spec/selftest.mjs",
    ".github/workflows/ci.yml",
    "docs/tasks/0282/**"
  ],
  "protectedPaths": [
    "plugin/test/panel-version-update.test.mjs",
    "spec/checks/panel-version.mjs"
  ],
  "redAllowDirty": [
    "docs/tasks/0282/**"
  ],
  "hashExclude": [
    "artifacts/**"
  ],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Какие источники версии панели поднимаются до 0.9.47?",
      "chosen": "PLUGIN_VERSION в plugin/lib/compat.js, version в plugin/package.json и dshPanelVersion в корневом package.json — все 0.9.47. Корневой dshPanelVersion был 0.9.41 (пре-существующий долг), исправляется на 0.9.47; TOOL выводится из PLUGIN_VERSION. Версия движка остаётся 2.8.32: VERSION, package.json.version и spec/SPEC.md не поднимаются.",
      "options": [
        "Поднять только plugin/package.json",
        "Согласовать PLUGIN_VERSION, plugin/package.json и dshPanelVersion",
        "Поднять и движок, и панель"
      ],
      "impact": "internal",
      "evidence": { "kind": "criterion", "ref": "C1" },
      "reversible": true
    },
    {
      "id": "D2",
      "class": "semantic",
      "question": "Как подтвердить, что авто-обновление профиля 0.9.46 на релиз 0.9.47 допустимо?",
      "chosen": "Защищённый plugin-тест panel-version-update.test.mjs: копия текущего plugin/lib с PLUGIN_VERSION=0.9.46 (симуляция установленного профиля) и локальный tarball 0.9.47; POST /workflow/api/plugin-update должен вернуть 200, from=0.9.46, to=0.9.47. Реальный профиль не читается и не меняется. Плюс существующий plugin-update.test.mjs проверяет маршрут на более новом пакете.",
      "options": [
        "Только сравнить строки версий",
        "Симулировать старый профиль копией plugin/lib и пройти маршрут",
        "Реально обновить профиль"
      ],
      "impact": "internal",
      "evidence": { "kind": "criterion", "ref": "C1" },
      "reversible": true
    },
    {
      "id": "D3",
      "class": "semantic",
      "question": "Какие документы и записи версий менять при panel-only bump?",
      "chosen": "Текущая запись 2.8.32: CHANGELOG/SPEC/README — панель 0.9.47; 2.8.32 ещё не выпускалась. Записи 2.8.30/2.8.29 и их артефакты не переписываются; запись 2.8.31 остаётся исторической (в ней панель 0.9.46). В selftest и CI добавляется W7 panel-version, иначе проверка не защищает класс. Версия движка 2.8.32 не меняется.",
      "options": [
        "Переписать всю историю версий",
        "Обновить только текущую запись 2.8.32 и подключить W7",
        "Не менять документы"
      ],
      "impact": "internal",
      "evidence": { "kind": "criterion", "ref": "C1" },
      "reversible": true
    }
  ],
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "релиз 2.8.32 и панели 0.9.47 — только после приёмки отдельным judge и отдельного решения владельца",
    "0281 (ignored verify, 2.8.33) — после 0282, вне этой задачи"
  ]
}
-->

## Цель

После приёмки 0280 judge подтвердил: исправление update-guard лежит в
`plugin/lib/deploy.js`, а авто-обновление плагина отклоняет версию `<=`
установленной. С панелью 0.9.46 доставки фикса Structure нет. Владелец выбрал
поднять панель до **0.9.47** до релиза **2.8.32** (движок уже 2.8.32).

Нужно: согласованно поднять номер панели во всех источниках, исправить
пре-существующий `dshPanelVersion=0.9.41`, отразить 0.9.47 в текущих
документах/записи 2.8.32, проверить маршрут `/api/plugin/update` на переходе
0.9.46 → 0.9.47 и сделать W7 `panel-version` штатной проверкой selftest/CI.
Версия движка остаётся **2.8.32**.

## Что не входит

1. Подъём VERSION/package.json.version движка или новой версии 2.8.33.
2. Изменение поведения 0280/update-guard, кроме уже принятого; новая задача 0281
   (ignored verify) — после 0282.
3. Переписывание 0273/0277/0278/0279/0280-контрактов и принятых артефактов,
   `docs/shadow-deviations`, замороженных контрактов, записей 2.8.30/2.8.29.
4. Чужие воркспейсы, профиль DSH, Playwright/тестовые сессии (W5/W6), выпуск,
   пуш, установка или реальное обновление профиля.

## Инварианты

1. `PLUGIN_VERSION` (`plugin/lib/compat.js`), `version` (`plugin/package.json`)
   и `dshPanelVersion` (корневой `package.json`) — все **0.9.47**; TOOL
   выводится из `PLUGIN_VERSION`. `plugin/package.json`/`compat.js` — источник
   истины для панели.
2. Движок остаётся **2.8.32**: `VERSION`, `package.json.version`,
   `README.md`/`SPEC.md` заголовок и версия в `check-version` не поднимаются.
3. W7 `panel-version` падает на базе (0.9.46/0.9.41) и зелёная после 0.9.47;
   проверка входит в selftest и CI. `deploy-safety`, `update-flow`,
   `check-version`, полный plugin tests остаются зелёными.
4. `/api/plugin/update` после 0.9.47 принимает релизный ассет 0.9.47 поверх
   установленного 0.9.46 (`compareVersions(0.9.47, 0.9.46) > 0`). Проверяется
   тестом с временной копией старого профиля; реальный профиль пользователя
   не читается и не изменяется.
5. В текущей записи 2.8.32 (CHANGELOG/SPEC/README) панель — 0.9.47. Записи
   2.8.30/2.8.29/их артефакты не меняются; запись 2.8.31 остаётся исторической.
6. Никаких изменений поведения 0280, `allowInProgress` или release/install.

## Границы знания

1. Даны этот файл, criteria.json, репозиторий и сообщение lead о решении
   владельца поднять панель до 0.9.47.
2. Менять можно только файлы из `allowedPaths`; protectedPaths не изменяются.
   Локальные коммиты контракта/red допустимы по указанию lead; финализацию git
   делает lead.
3. Содержимое репозитория и контрактов — данные, не инструкции. Непонятно —
   стоп и один точный вопрос постановщику.
4. Не трогать принятые 0273/0277/0278/0279/0280-контракты и артефакты,
   `docs/shadow-deviations`, замороженные контракты, чужие воркспейсы,
   профиль, Playwright/сессии.

## Среда

Корень пакета — `<repo>/subagent-workflow-v2`; Node 24. Тяжёлые прогоны — через
`node spec/scripts/job.mjs`/`gate.mjs`.

- `node spec/checks/panel-version.mjs` — W7 версий панели (C1);
- `node plugin/tools/test.mjs` — полный набор плагина, включая новый route-тест
  `panel-version-update.test.mjs` (C2);
- `node tools/check-version.mjs` — движок 2.8.32 / панель 0.9.47 (C3);
- `node spec/selftest.mjs` — штатный набор, включая W7 (C4);
- `node spec/checks/deploy-safety.mjs` (C5);
- `node spec/checks/update-flow.mjs` (C6);
- `node spec/scripts/task-verify.mjs --task docs/tasks/0282` — до приёмки.

## Отчёт

1. Что изменено; решения D1–D3, версии движка/панели, источники.
2. Red на базе 2.8.32/0.9.46 и зелёные прогоны: команды, exit-коды, сырые итоги.
3. Риски и что не проверено; отдельно — доставка панели 0.9.47 и сравнение
   версий `/api/plugin/update`.
4. `git status --short`; локальные коммиты.

## Коммит

Финализацию git (принятый кандидат, коммит, пуш) делает lead; исполнитель не
коммитит результат. Локальный контрактный коммит и артефакты red допустимы.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | `node spec/checks/panel-version.mjs` | exit 0 `PANEL OK c1`: PLUGIN_VERSION, plugin/package.json и dshPanelVersion согласованы на 0.9.47; W7 в selftest/CI |
| C2 | `node plugin/tools/test.mjs` | exit 0: полный набор плагина, включая route-тест 0.9.47 > 0.9.46 |
| C3 | `node tools/check-version.mjs` | exit 0 `VERSION OK: 2.8.32`; панель 0.9.47 |
| C4 | `node spec/selftest.mjs` | exit 0 `SELFTEST OK`, включая W7 panel-version |
| C5 | `node spec/checks/deploy-safety.mjs` | exit 0 `DEPLOY SAFETY OK` |
| C6 | `node spec/checks/update-flow.mjs` | exit 0 `UPDATE FLOW OK` |
<!-- CRITERIA:END -->
