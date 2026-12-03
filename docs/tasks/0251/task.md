# Задание 0251. Мягкий выход проверки P0 приёмки

<!-- TASK-META
{
  "id": "0251",
  "version": 1,
  "title": "acceptance-p0: сбой фикстуры печатает FAIL с причиной, а не стек",
  "risk": "low",
  "created": "2026-12-03",
  "owner": "координатор",
  "executor": "subagent:coordinator",
  "acceptor": "subagent:judge",
  "acceptorNode": "judge",
  "issuedBy": {
    "kind": "agent",
    "session": "session-lead",
    "model": "deepseek-v4.1-flash"
  },
  "base": "HEAD",
  "criteria": "criteria.json",
  "allowedPaths": [
    "docs/tasks/0251/**"
  ],
  "protectedPaths": [
    "spec/checks/acceptance-p0.mjs",
    "spec/selftest.mjs",
    "spec/scripts/**",
    "spec/lib/**",
    "plugin/**",
    "tools/**",
    "docs/facts/**",
    "INSTALL.md",
    "VERSION",
    "package.json",
    "CHANGELOG.md"
  ],
  "redAllowDirty": [
    "docs/tasks/0251/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Как проверка сообщает о сбое фикстуры",
      "chosen": "Печатать ACCEPTANCE P0 FAIL с причиной и выходить 1, как остальные проверки пакета. Раньше отказ guard на коммите фикстуры выходил uncaught-исключением: в логе стек вместо строки FAIL, и непонятно, что именно проверять. Для проверки самого пути добавлен --force-failure: фикстура падает на первом коммите. Продукт не меняется.",
      "options": [
        "оставить стек как есть",
        "мягкий выход с причиной"
      ],
      "impact": "internal",
      "evidence": {
        "kind": "criterion",
        "ref": "C1"
      },
      "reversible": true
    }
  ],
  "resultShape": {
    "artifact": "правка acceptance-p0.mjs + red-before.md",
    "format": "код+проверка",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "войдёт в согласованный релиз обоих плагинов (workflow + structure)"
  ]
}
-->

## Цель

Проверка `acceptance-p0.mjs` при сбое фикстуры падала uncaught-исключением: в логе стек вместо
строки `FAIL`, и по нему непонятно, что проверять. Теперь сбой печатает `ACCEPTANCE P0 FAIL: причина`
и выходит 1; путь проверяется флагом `--force-failure` (фикстура падает на первом коммите).
Продукт не меняется — только диагностика проверки.

Красный до правки: `docs/tasks/0251/red-before.md` (флаг игнорировался, exit 0).

## Что не входит

1. Правка guard или движка — они тут не при чём.
2. Переделка сценариев A/B — они не меняются.
3. Релиз — войдёт в согласованный выпуск обоих плагинов.

## Инварианты

1. Обычный прогон остаётся зелёным (`ACCEPTANCE P0 OK`).
2. Сбой фикстуры печатает строку FAIL с причиной, без стека.
3. Код возврата при сбое — 1.

## Границы знания

1. Менять можно только allowedPaths; проверка фиксируется контрактом.
2. Чужой воркспейс не открываем.

## Среда

Ubuntu 24.04 (WSL2), node 24; фикстура — временный каталог.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммит — через `tools/commit.sh`.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | сбой фикстуры печатает FAIL, а не стек | exit 1, ACCEPTANCE P0 FAIL |
| C2 | проверка P0 приёмки зелёная | exit 0, ACCEPTANCE P0 OK |
<!-- CRITERIA:END -->
