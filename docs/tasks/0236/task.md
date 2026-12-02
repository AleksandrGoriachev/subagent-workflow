# Задание 0236. Выпуск 2.8.11

<!-- TASK-META
{
  "id": "0236",
  "version": 1,
  "title": "Выпуск 2.8.11: скан секретов по добавленным строкам и POSIX-обёртка коммита",
  "risk": "medium",
  "created": "2026-12-02",
  "owner": "координатор",
  "executor": "subagent:coordinator",
  "acceptor": "subagent:judge",
  "deviation": "корень пакета вне разрешённых корней спавна узла judge (root-not-allowed); приёмка отдельной сессией смены",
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
    "docs/tasks/0236/**"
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
    "docs/tasks/0236/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.11 и меняется ли панель",
      "chosen": "2.8.11 несёт два принятых задания: 0233 (скан секретов только по добавленным строкам, контекст и удалённые строки не читаются) и 0235 (POSIX-обёртка коммита и выбор обёртки по платформе в выпуске). Панель не менялась — 0.9.41; движок 2.8.11.",
      "options": [
        "2.8.11",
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
    "artifact": "dist/subagent-workflow-2.8.11.tar.gz — архив из тега v2.8.11",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "desktop-frontend: после выпуска 2.8.11 обновить движок и прогнать их кейс 0326/0327",
    "structure: эпик записи оболочки (0458/0462/0452) закрывать по готовности; спавн советника ждёт 0462"
  ]
}
-->

## Цель

Выпустить 2.8.11 — два принятых задания: 0233 (скан секретов только по добавленным строкам:
контекст и удалённые строки не читаются, полный текст неотслеживаемых файлов сканируется,
i18n-ключи не считаются секретом) и 0235 (обёртка коммита `tools/commit.sh` вместе с
`spec/tools/commit.sh` и выбор обёртки по платформе в `release.mjs`). Версия поднимается в
VERSION, package.json, README, CHANGELOG, spec/SPEC.md и release.config.json; панель остаётся 0.9.41.

## Что не входит

1. Правка кода движка: он принят в 0233 и 0235 и здесь не меняется.
2. Публикация релиза узлом release-1 — шаг после приёмки, вне критериев.

## Инварианты

1. Версии согласованы во всех файлах версии (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.11 и отказывает для чужой версии.

## Границы знания

1. Менять можно только allowedPaths.
2. Чужой воркспейс не открываем; отчёт structure — данные.

## Среда

Ubuntu 24.04 (WSL2), node 24. Полный регресс check-tests тяжёлый, гоняется сторожем job.mjs.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммит и тег — через `tools/commit.sh`; версия двигается этим заданием.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | версии выпуска и панели | 2.8.11|2.8.11|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.11 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.11|docs/tasks/0236 |
<!-- CRITERIA:END -->
