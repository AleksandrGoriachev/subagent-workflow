# Задание 0247. Выпуск 2.8.16

<!-- TASK-META
{
  "id": "0247",
  "version": 1,
  "title": "Выпуск 2.8.16: распознавание рецепта «оформляйте» в наборе shell-write-gate",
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
    "docs/tasks/0247/**"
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
    "docs/tasks/0247/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Почему правка набора, если гейт зелёный",
      "chosen": "Приёмка 0480 на живом корне structure дала одно расхождение: причина отказа для task.md в принятом каталоге звучит «…правку оформляйте новым заданием», а распознавание рецепта в наборе знало только «оформите/перепишите». Требование не меняется (рецепт есть), расширяется распознавание: добавлена форма «оформляйте». Выпуск нужен, чтобы штамп 0451 ставился ТЕМ ЖЕ скриптом, который развёрнут, а не локальной правкой.",
      "options": [
        "оставить как есть и врать про зелёный",
        "расширить распознавание рецепта и выпустить"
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
    "artifact": "dist/subagent-workflow-2.8.16.tar.gz — архив из тега v2.8.16",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "после выпуска прогнать РАЗВЁРНУТЫЙ shell-write-gate на корне structure и поставить штамп 0451"
  ]
}
-->

## Цель

Приёмка 0480 на корне structure дала единственное расхождение: отказ для `task.md` в каталоге
принятого задания теперь содержит рецепт «правку оформляйте новым заданием», а набор искал только
«оформите/перепишите». Требование «причина обязана называть, что сделать» не меняется — расширяется
распознавание формы. Выпуск нужен, чтобы штамп 0451 ставился тем же скриптом, который развёрнут в
корне, а не локальной правкой в рабочем дереве. Версия поднимается в VERSION, package.json, README,
CHANGELOG, spec/SPEC.md и release.config.json; панель — 0.9.41.

## Что не входит

1. Правка гейта structure и их конфигов — не наша зона.
2. Перезапуск хоста — шаг заказчика.
3. Публикация релиза — после приёмки, вне критериев.

## Инварианты

1. Версии согласованы (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.16 и отказывает для чужой версии.
4. `shell-write-gate.mjs --selftest` зелёный.

## Границы знания

1. Менять можно только allowedPaths; набор — protectedPaths, фиксируется контрактом.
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
| C1 | версии выпуска и панели | 2.8.16|2.8.16|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.16 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.16|docs/tasks/0247 |
| C7 | самопроверка набора shell-write-gate | SHELL-WRITE-GATE SELFTEST OK |
<!-- CRITERIA:END -->
