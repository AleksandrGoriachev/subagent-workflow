# Задание 0224. Выпуск 2.8.9

<!-- TASK-META
{
  "id": "0224",
  "version": 2,
  "title": "Выпуск 2.8.9 (переиздание 0223): исполнитель доказывается записью спавна",
  "risk": "medium",
  "created": "2026-11-30",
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
    "docs/tasks/0224/**"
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
    "docs/tasks/0224/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.9 и меняется ли панель",
      "chosen": "Только принятое 0222: запись спавна executor-spawn.json (task-spawn из ответа хоста), приёмка требует запись + узел + childId != сессия verify/issuedBy, acceptance.json несёт executorSpawn, executor-run остаётся записью verify, недоступный журнал — note. Панель не менялась — 0.9.41; движок 2.8.9.",
      "options": [
        "2.8.9",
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
    "artifact": "dist/subagent-workflow-2.8.9.tar.gz — архив из тега v2.8.9",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "structure: включить executor.policy=fail на новых контрактах после 2.8.9",
    "structure 0451: перекрытие обхода «запись файла командой оболочки» — согласование после эпика"
  ]
}
-->

## Цель

Выпустить 2.8.9 — принятое в 0222: исполнитель доказывается записью спавна
(`executor-spawn.json` от `task-spawn`), а не сессией того, кто запустил verify; приёмка требует запись,
совпадение узла и `childId ≠ сессия verify/issuedBy`; недоступный журнал — `note`, не отказ.

Версия поднимается в VERSION, package.json, README, CHANGELOG, spec/SPEC.md и release.config.json;
панель остаётся 0.9.41.

## Что не входит

0. `acceptorNode` не объявляется намеренно: узел judge не может быть заспавнен для корня пакета
   (`root-not-allowed` — корень вне разрешённого списка спавна), поэтому приёмка идёт по `deviation`:
   отдельной сессией с ключом agent-judge. Объявленный узел без свидетельства запуска — отказ P3
   (проверено: приёмка 0223 отклонена с `acceptor-not-launched`), а объявление, которое нельзя
   подтвердить, хуже честного отклонения.

1. Правка кода движка: он принят в 0222 и здесь не меняется.
2. Attest от исполнителя — отдельное задание после согласования со structure.
3. Публикация релиза узлом release-1 — шаг после приёмки, вне критериев.

## Инварианты

1. Версии согласованы во всех файлах версии (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается: устройство панели в 2.8.9 не менялось.
3. Предполёт release.mjs проходит для 2.8.9 и отказывает для чужой версии.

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
| C1 | версии выпуска и панели | 2.8.9|2.8.9|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.9 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.9|docs/tasks/0223 |
<!-- CRITERIA:END -->
