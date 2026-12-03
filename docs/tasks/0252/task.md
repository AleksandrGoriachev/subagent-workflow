# Задание 0252. Выпуск 2.8.18 (пара с 1.0.93)

<!-- TASK-META
{
  "id": "0252",
  "version": 1,
  "title": "Выпуск 2.8.18: §10 в наборе, мягкий выход приёмки, пара с 1.0.93",
  "risk": "medium",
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
    "VERSION",
    "package.json",
    "README.md",
    "CHANGELOG.md",
    "spec/SPEC.md",
    "release.config.json",
    "docs/tasks/0252/**"
  ],
  "protectedPaths": [
    "spec/checks/shell-write-gate.mjs",
    "spec/checks/acceptance-p0.mjs",
    "spec/scripts/**",
    "spec/lib/**",
    "plugin/**",
    "tools/**",
    "INSTALL.md",
    "docs/facts/**"
  ],
  "redAllowDirty": [
    "docs/tasks/0252/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.18 и когда публиковать",
      "chosen": "0251 (мягкий выход acceptance-p0) и §10 файла векторов: M6 (node -e с child_process в чувствительном cwd — deny целиком), M7a/M7b (чистое чтение — allow). Публикация — только вместе с 1.0.93 structure: пара проверяется по coordination/RELEASE-PAIR.md, иначе у заказчика окажется несовместимый набор. Прогон 0451 на коммите 0c42419 — 77/77, движок 2.8.17.",
      "options": [
        "выпустить 2.8.18 сразу",
        "держать до 1.0.93 и выпустить парой"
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
    "artifact": "dist/subagent-workflow-2.8.18.tar.gz — архив из тега v2.8.18",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "после 1.0.93: поставить оба пакета, прогнать 7 критериев пары, опубликовать 2.8.18, записать пару в RELEASE-PAIR.md"
  ]
}
-->

## Цель

Выпустить 2.8.18 — версию нашей стороны пары с structure 1.0.93. Входит: 0251 (сбой фикстуры
`acceptance-p0` печатает FAIL с причиной, а не стек) и §10 файла векторов — M6 (`node -e` с
`child_process`/`eval`/`Function` в чувствительном cwd — deny целиком), M7a/M7b (чистое чтение —
allow), FD5 уже в наборе. Публикация держится до тега 1.0.93: пара выпускается вместе и проверяется
по `coordination/RELEASE-PAIR.md`.

## Что не входит

1. Правка плагина structure — их пакет 1.0.93.
2. Публикация до готовности пары — держим.
3. Перенос штампа 0451 на новую пару — штамп пары оформляется отдельно.

## Инварианты

1. Версии согласованы (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.18 и отказывает для чужой версии.
4. `shell-write-gate.mjs --selftest` зелёный, включая §10.

## Границы знания

1. Менять можно только allowedPaths; набор и движок фиксируются контрактом.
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
| C1 | версии выпуска и панели | 2.8.18|2.8.18|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.18 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.18|docs/tasks/0252 |
| C7 | самопроверка набора shell-write-gate | SHELL-WRITE-GATE SELFTEST OK |
<!-- CRITERIA:END -->
