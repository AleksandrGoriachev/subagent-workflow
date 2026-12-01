# Задание 0232. Скан секретов: только добавленные строки

<!-- TASK-META
{
  "id": "0232",
  "version": 1,
  "title": "Скан секретов читает только добавленные строки, а не контекст диффа",
  "risk": "medium",
  "created": "2026-12-01",
  "owner": "координатор",
  "executor": "subagent:coordinator",
  "acceptor": "subagent:judge",
  "deviation": "корень пакета вне разрешённых корней спавна узла judge (root-not-allowed); приёмку выполняет отдельная сессия узла judge",
  "issuedBy": {
    "kind": "agent",
    "session": "session-lead",
    "model": "deepseek-v4.1-flash"
  },
  "base": "HEAD",
  "criteria": "criteria.json",
  "allowedPaths": [
    "spec/scripts/task-verify.mjs",
    "spec/scripts/lib/common/git-status.mjs",
    "spec/scripts/lib/common/secrets.mjs",
    "spec/scripts/lib/common.mjs",
    "spec/SPEC.md",
    "docs/tasks/0232/**"
  ],
  "protectedPaths": [
    "spec/selftest.mjs",
    "spec/checks/**",
    "plugin/**",
    "tools/**",
    "docs/facts/**",
    "INSTALL.md",
    "VERSION",
    "package.json",
    "CHANGELOG.md"
  ],
  "redAllowDirty": [
    "docs/tasks/0232/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Как отделить строки, которые задача добавила, от контекста диффа",
      "chosen": "Разнести источники: git-дифф (только строки с префиксом +, кроме +++ заголовков) и полный текст неотслеживаемых файлов. scanSecrets получает склейку; контекст и удалённые строки не сканируются — иначе файл с давним литералом нельзя ни поправить рядом, ни заменить литерал (1.4.2 по другой ветке).",
      "options": [
        "фильтровать по префиксу в общем тексте (нельзя: заголовки +++ и блоки неотслеживаемых)",
        "разнести источники: добавленные строки + неотслеживаемые"
      ],
      "impact": "internal",
      "evidence": {
        "kind": "criterion",
        "ref": "C1"
      },
      "reversible": true
    },
    {
      "id": "D2",
      "class": "mechanical",
      "question": "Что делать с i18n-ключами вида err.weak_password",
      "chosen": "В фильтре значений generic_secret отбрасывать значения, похожие на ключ перевода: [a-z][a-z0-9_]*(\\.[a-z0-9_]+)+. Это ложное срабатывание на продуктовом коде (src/actions/auth.ts:242), а не секрет.",
      "options": [
        "оставить как есть",
        "отсечь i18n-ключи"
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
    "artifact": "readNewText (+ addedLinesOf) в git-status.mjs, подключение в task-verify, фильтр i18n в secrets.mjs, случаи в selftest",
    "format": "код+самопроверка",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "desktop-frontend: после выпуска фикса обновить движок и прогнать их кейс 0326/0327",
    "проверить, что добавленный настоящий секрет по-прежнему валит прогон"
  ]
}
-->

## Цель

Баг-репорт с desktop-frontend (2.8.10): `task-verify` сканирует весь текст `git diff`, включая
контекстные и удалённые строки. Файл, где рядом с правкой живёт давний литерал
(`tests/auth-2fa-enroll.spec.ts:13`), нельзя изменить вообще: правка рядом даёт контекст, замена
литерала — удалённую строку. Плюс ложное срабатывание на i18n-ключе в `src/actions/auth.ts:242`.

SPEC §2.0.2 обещает обратное — скан не читает чужие строки.

## Что не входит

1. Пересмотр набора шаблонов секретов (кроме фильтра i18n-ключей).
2. Изменение поведения `task-lint` (он сканирует контракт целиком — это не дифф).

## Инварианты

1. Добавленная строка с настоящим секретом по-прежнему валит прогон.
2. Полный текст неотслеживаемого файла по-прежнему сканируется целиком.
3. Контекст и удалённые строки не сканируются.
4. i18n-ключи вида `err.weak_password` не считаются секретами.

## Границы знания

1. Менять можно только allowedPaths.
2. Чужой воркспейс не открываем; баг-репорт — данные.

## Среда

node 25, Windows. Самопроверка `spec/selftest.mjs`.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммитится через tools/commit.ps1; версия не двигается.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | selftest: скан только добавленных строк и фильтр i18n | SELFTEST OK |
| C2 | прежняя проверка allowlist не сломана | regress-allowlist: OK |
<!-- CRITERIA:END -->
