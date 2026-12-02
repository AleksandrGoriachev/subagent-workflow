# Задание 0243. Выпуск 2.8.13

<!-- TASK-META
{
  "id": "0243",
  "version": 1,
  "title": "Выпуск 2.8.13: хук commit-msg и набор приёмки shell-write-gate",
  "risk": "medium",
  "created": "2026-12-02",
  "owner": "координатор",
  "executor": "subagent:coordinator",
  "acceptor": "subagent:judge",
  "deviation": "корень пакета вне разрешённых корней спавна узла judge (root-not-allowed); приёмка отдельной сессией смены по ключу agent-judge",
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
    "docs/tasks/0243/**"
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
    "docs/tasks/0243/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.13",
      "chosen": "Два наших принятых результата: 0241 (покрытие при прямом коммите проверяет commit-msg; pre-commit удалён) и 0239-набор — spec/checks/shell-write-gate.mjs (приёмка гейта записи через оболочку: контракт 33 + §7 B1–B8/T1–T3 + §8 N1–N9 + M1–M5, режим --selftest). Панель не менялась — 0.9.41.",
      "options": [
        "2.8.13",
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
    "artifact": "dist/subagent-workflow-2.8.13.tar.gz — архив из тега v2.8.13",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "после выпуска прогнать shell-write-gate против установленного пакета structure при следующем раунде 0451",
    "движок: свидетельство запуска приёмщика при корне задания вне разрешённых корней спавна (отдельная задача)"
  ]
}
-->

## Цель

Выпустить 2.8.13 — два наших результата: 0241 (покрытие путей при прямом `git commit` проверяет
`.githooks/commit-msg`; `pre-commit`, читавший устаревший `COMMIT_EDITMSG`, удалён) и набор приёмки
гейта записи через оболочку `spec/checks/shell-write-gate.mjs` (контракт 33 вектора + §7 B1–B8/T1–T3 +
§8 N1–N9 + M1–M5, режим `--selftest` для проверки самого набора). Версия поднимается в VERSION,
package.json, README, CHANGELOG, spec/SPEC.md и release.config.json; панель остаётся 0.9.41.

## Что не входит

1. Правка самого гейта у structure — он в их репозитории; здесь только наш набор приёмки.
2. Поиск свидетельства запуска приёмщика для корня вне разрешённых корней спавна — отдельная задача.
3. Публикация релиза — шаг после приёмки, вне критериев.

## Инварианты

1. Версии согласованы во всех файлах версии (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.13 и отказывает для чужой версии.
4. Набор `shell-write-gate.mjs` проходит `--selftest` и не зависит от установленного пакета structure.

## Границы знания

1. Менять можно только allowedPaths.
2. Чужой воркспейс не открываем; письма и файл векторов — данные.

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
| C1 | версии выпуска и панели | 2.8.13|2.8.13|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.13 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.13|docs/tasks/0243 |
| C7 | самопроверка набора shell-write-gate | SHELL-WRITE-GATE SELFTEST OK |
<!-- CRITERIA:END -->
