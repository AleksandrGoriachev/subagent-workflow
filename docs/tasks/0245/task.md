# Задание 0245. Выпуск 2.8.14

<!-- TASK-META
{
  "id": "0245",
  "version": 1,
  "title": "Выпуск 2.8.14: свидетельство запуска приёмщика через родительские корни",
  "risk": "medium",
  "created": "2026-12-02",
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
    "VERSION",
    "package.json",
    "README.md",
    "CHANGELOG.md",
    "spec/SPEC.md",
    "release.config.json",
    "docs/tasks/0245/**"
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
    "docs/tasks/0245/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.14",
      "chosen": "Принятое 0244: поиск свидетельства запуска приёмщика по родительским корням, если под корнем задания журнала нет. Это снимает отклонение root-not-allowed: приёмка заданий пакета может идти через спавн узла judge (в этом релизе приёмка 0245 впервые подписана именно так). Панель не менялась — 0.9.41.",
      "options": [
        "2.8.14",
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
    "artifact": "dist/subagent-workflow-2.8.14.tar.gz — архив из тега v2.8.14",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "после выпуска приёмка заданий пакета идёт через спавн узла judge без отклонения",
    "desktop-frontend: прогнать кейс 0326/0327 на 2.8.13+"
  ]
}
-->

## Цель

Выпустить 2.8.14 — принятое 0244: `findAcceptorLaunch` ищет журнал запусков под корнем задания,
а если его нет — по родительским каталогам (не глубже 10 уровней), беря первую запись с совпадением
`childId` и узла. Причина: задание живёт в пакете, спавн узла разрешён только для корней воркспейсов,
и свидетельство лежало «этажом выше» — приёмка через спавн узла была невозможна. Версия поднимается
в VERSION, package.json, README, CHANGELOG, spec/SPEC.md и release.config.json; панель — 0.9.41.

## Что не входит

1. Расширение `roots` панели structure — их конфигурация.
2. Правка формата журнала запусков — он чужой.
3. Публикация релиза — шаг после приёмки, вне критериев.

## Инварианты

1. Версии согласованы (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.14 и отказывает для чужой версии.
4. Набор `shell-write-gate.mjs` проходит `--selftest`.

## Границы знания

1. Менять можно только allowedPaths.
2. Чужой воркспейс не открываем.

## Среда

Ubuntu 24.04 (WSL2), node 24.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммит и тег — через `tools/commit.sh`; версия двигается этим заданием.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | версии выпуска и панели | 2.8.14|2.8.14|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.14 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.14|docs/tasks/0245 |
| C7 | самопроверка набора shell-write-gate | SHELL-WRITE-GATE SELFTEST OK |
<!-- CRITERIA:END -->
