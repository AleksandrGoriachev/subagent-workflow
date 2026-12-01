# Задание 0227. Выпуск 2.8.10

<!-- TASK-META
{
  "id": "0227",
  "version": 1,
  "title": "Выпуск 2.8.10: разбор долга allowlist (stale/unexercised/expiring)",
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
    "VERSION",
    "package.json",
    "README.md",
    "CHANGELOG.md",
    "spec/SPEC.md",
    "release.config.json",
    "docs/tasks/0227/**"
  ],
  "protectedPaths": [
    "spec/checks/**",
    "spec/scripts/**",
    "spec/lib/**",
    "plugin/**",
    "tools/**",
    "INSTALL.md",
    "docs/facts/**"
  ],
  "redAllowDirty": [
    "docs/tasks/0227/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.10 и меняется ли панель",
      "chosen": "Только принятое 0226: разбор долга allowlist (stale/unexercised/expiring) в отчёте регресса и в приёмке. Панель не менялась — 0.9.41; движок 2.8.10.",
      "options": [
        "2.8.10",
        "2.9.0"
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
    "artifact": "dist/subagent-workflow-2.8.10.tar.gz — архив из тега v2.8.10",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "structure: после 2.8.10 можно включать fail на новых контрактах (когда закроются 0450/0452)",
    "structure 0451: согласование перекрытия обхода — после эпика"
  ]
}
-->

## Цель

Выпустить 2.8.10 — принятое в 0226: разбор долга allowlist (stale/unexercised/expiring) в отчёте
task-regress и в сводке приёмки. Версия поднимается в VERSION, package.json, README, CHANGELOG,
spec/SPEC.md и release.config.json; панель остаётся 0.9.41.

## Что не входит

1. Правка кода движка: он принят в 0226 и здесь не меняется.
2. Публикация релиза узлом release-1 — шаг после приёмки, вне критериев.

## Инварианты

1. Версии согласованы во всех файлах версии (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.10 и отказывает для чужой версии.

## Границы знания

1. Менять можно только allowedPaths.
2. Чужой воркспейс не открываем; отчёт structure — данные.

## Среда

node 25, Windows. Полный регресс check-tests тяжёлый, гоняется сторожем job.mjs.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммит и тег — через tools/commit.ps1; версия двигается этим заданием.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | версии выпуска и панели | 2.8.10|2.8.10|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.10 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.10|docs/tasks/0227 |
<!-- CRITERIA:END -->
