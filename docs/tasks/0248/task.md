# Задание 0248. Починка красного чека acceptance-p0

<!-- TASK-META
{
  "id": "0248",
  "version": 1,
  "title": "Проверка P0 приёмки: фикстура покрывает .gitignore от init",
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
    "docs/tasks/0248/**"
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
    "docs/tasks/0248/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что чинить: проверку или продукт",
      "chosen": "Проверку. Дефект не в guard: init законно пишет .gitignore в фикстуру, а контракт задания 0001 объявляет protectedPaths только для task.md/criteria.json, поэтому guard отказывает «не покрыт: .gitignore». Добавляю '.gitignore' в protectedPaths фикстуры — контракт сам объявляет файл, который создаёт init, и guard пропускает его как покрытый. Продукт не меняется.",
      "options": [
        "ослабить guard для .gitignore",
        "объявить .gitignore в protectedPaths фикстуры"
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
    "artifact": "правка фикстуры acceptance-p0.mjs + лог падения до правки",
    "format": "код+проверка",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "в проверке остаётся грубый выход: падение фикстуры валит чек uncaught-исключением (стек вместо FAIL-строки) — оформить отдельной задачей, когда дойдут руки"
  ]
}
-->

## Цель

Проверка `spec/checks/acceptance-p0.mjs` красная не из-за продукта, а из-за собственной фикстуры:
`init` создаёт в фикстуре `.gitignore`, первый коммит идёт `git add -A`, а контракт задания 0001
объявляет `protectedPaths` только для `task.md` и `criteria.json`. Guard честно отказывает
«не покрыт: .gitignore», и проверка падает uncaught-исключением на коммите.

Исправление: фикстура объявляет `.gitignore` в `protectedPaths` — контракт сам покрывает файл,
который создаёт `init`. Продукт не меняется.

Падение до правки: `docs/tasks/0248/red-before.md` (exit 1, `commit: task-guard: коммит отклонён —
не покрыт: .gitignore`).

## Что не входит

1. Ослабление guard для `.gitignore` — это уменьшило бы покрытие, а не починило фикстуру.
2. Переделка выхода проверки на мягкий FAIL — отдельная задача (followUp).

## Инварианты

1. Проверка проверяет продукт, а не спорит с guard о путях фикстуры.
2. Покрытие не ослабляется: `.gitignore` объявлен в контракте, а не прощён глобально.
3. `selftest` пакета остаётся зелёным.

## Границы знания

1. Менять можно только allowedPaths; проверки и скрипты движка не трогаются.
2. Чужой воркспейс не открываем.

## Среда

Ubuntu 24.04 (WSL2), node 24; фикстура — временный каталог с init и git.

## Отчёт

Отчёт — критерии, verify.log и red-before.log.

## Коммит

Коммит — через `tools/commit.sh`.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | проверка P0 приёмки зелёная | ACCEPTANCE P0 OK |
| C2 | selftest пакета | SELFTEST OK |
<!-- CRITERIA:END -->
