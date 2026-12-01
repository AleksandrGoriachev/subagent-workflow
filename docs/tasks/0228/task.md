# Задание 0228. Процесс: pre-commit хук пакета

<!-- TASK-META
{
  "id": "0228",
  "version": 1,
  "title": "Процесс: pre-commit хук пакета — покрытие при прямом коммите",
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
    ".githooks/**",
    ".gitattributes",
    "tools/commit.ps1",
    "spec/SPEC.md",
    "docs/tasks/0228/**"
  ],
  "protectedPaths": [
    "spec/checks/**",
    "spec/scripts/**",
    "plugin/**",
    "docs/facts/**",
    "INSTALL.md",
    "VERSION",
    "package.json",
    "CHANGELOG.md"
  ],
  "redAllowDirty": [
    "docs/tasks/0228/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Чем закрыть прямое коммит-нарушение в репозитории пакета",
      "chosen": "Хук .githooks/pre-commit с task-guard --staged, подключаемый commit.ps1 (core.hooksPath). Честная граница: хук обходится --no-verify и -c core.hooksPath, поэтому он не заменяет процессный гейт, а закрывает молчаливый путь по умолчанию; в SPEC это сказано прямо, а не выдано за полную защиту.",
      "options": [
        "только дисциплина + commit.ps1",
        "хук pre-commit",
        "перенос репозитория под корень со структура"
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
    "artifact": ".githooks/pre-commit + установка hooksPath в commit.ps1 + проверка commit-hook",
    "format": "код+проверка на стенде",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "structure 0451: обход записи оболочкой — их гейт; наш хук это не закрывает",
    "перенос пакета под гейтованный корень — отдельная тема, не решаем здесь"
  ]
}
-->

## Цель

При снятии базовой линии обхода (0451) выяснилось: в репозитории пакета нет ни одной активной
проверки на коммит — в .git/hooks только *.sample, core.hooksPath не задан, поэтому прямой
`git commit` проходит молча, а правило «коммит только через commit.ps1» держится дисциплиной.

Закрываем молчаливый путь по умолчанию: `.githooks/pre-commit` зовёт `task-guard --staged`, а
`commit.ps1` выставляет `core.hooksPath=.githooks`.

## Что не входит

1. Полная защита от обхода: `--no-verify` и `-c core.hooksPath` снимают хук — это сказано в SPEC
   прямо; настоящая защита — процессный гейт в гейтованном корне, а не хук.
2. Перенос репозитория пакета под корень со структурой.
3. Правка гейта структуры (их 0451/0455).

## Инварианты

1. Хук не мешает штатному пути: `commit.ps1` уже проверяет покрытие, повторная проверка тем же
   `task-guard --staged` идемпотентна.
2. Метка обхода `[workflow-bypass: ...]` в сообщении коммита допускает непокрытый путь и через хук.
3. Хук лежит в LF: git на Windows исполняет его через sh. 

## Границы знания

1. Менять можно только allowedPaths; проверка `commit-hook.mjs` — protectedPaths.
2. Чужой воркспейс не открываем.

## Среда

node 25, Windows, git для Windows. Стенд в проверке — временный репозиторий.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммитится через tools/commit.ps1; версия не двигается.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | хук, установка hooksPath и поведение (отказ/метка/стенд) | COMMIT-HOOK OK |
| C2 | selftest пакета | SELFTEST OK |
<!-- CRITERIA:END -->
