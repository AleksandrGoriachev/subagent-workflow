# Задание 0246. Выпуск 2.8.15

<!-- TASK-META
{
  "id": "0246",
  "version": 1,
  "title": "Выпуск 2.8.15: набор shell-write-gate с §9 (F1–F6)",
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
    "docs/tasks/0246/**"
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
    "docs/tasks/0246/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.15",
      "chosen": "Набор shell-write-gate дополнен §9 файла векторов (0474): F1–F6 — обязательные allow (слив 2>&1, xargs с читающей программой, /dev/null, heredoc/herestring, финализация принятого задания, выдача контракта, >& /tmp), и контрольные FD1–FD5, которые обязаны остаться deny. Приёмка гейта возможна только в режиме writePolicy=fail; на warn пробник понижает deny до allow и прогон ничего не доказывает.",
      "options": [
        "2.8.15",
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
    "artifact": "dist/subagent-workflow-2.8.15.tar.gz — архив из тега v2.8.15",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "после штампа structure включает writePolicy: fail и делает живой прогон; нужен перезапуск хоста",
    "acceptance-p0 — починить красный чек (наш дефект фикстуры)"
  ]
}
-->

## Цель

Выпустить 2.8.15 — обновлённый набор приёмки гейта записи `spec/checks/shell-write-gate.mjs`:
к контракту 33 и §7/§8 добавлена группа §9 файла векторов — F1–F6 (обязательные allow: слив `2>&1`,
`xargs` с читающей программой, `/dev/null`, heredoc/herestring, финализация в каталог принятого
задания, выдача нового контракта, `>& /tmp`) и контрольные FD1–FD5 (обязательные deny: `>& lib/app.js`,
`> lib/app.js 2>&1`, `xargs rm`, `xargs tee`, `task.md` в принятом каталоге). Версия поднимается
в VERSION, package.json, README, CHANGELOG, spec/SPEC.md и release.config.json; панель — 0.9.41.

## Что не входит

1. Правка гейта structure (их репозиторий) и их конфигов режима.
2. Перезапуск хоста — отдельный шаг заказчика.
3. Публикация релиза — шаг после приёмки, вне критериев.

## Инварианты

1. Версии согласованы (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.15 и отказывает для чужой версии.
4. `shell-write-gate.mjs --selftest` зелёный: «хороший» пробник — 0 расхождений, «дырявый» —
   ловится каждый deny-вектор.

## Границы знания

1. Менять можно только allowedPaths; набор — protectedPaths, он фиксируется контрактом.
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
| C1 | версии выпуска и панели | 2.8.15|2.8.15|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.15 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.15|docs/tasks/0246 |
| C7 | самопроверка набора shell-write-gate | SHELL-WRITE-GATE SELFTEST OK |
<!-- CRITERIA:END -->
