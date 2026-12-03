# Задание 0250. Выпуск 2.8.17

<!-- TASK-META
{
  "id": "0250",
  "version": 1,
  "title": "Выпуск 2.8.17: подтверждённый noRed зачитывается тенью движка",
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
    "docs/tasks/0250/**"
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
    "docs/tasks/0250/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Что входит в 2.8.17",
      "chosen": "Принятое 0249: конвертация фактов зачитывает подтверждённый noRed (risk=low, redKind=noRed, непустая причина, непроваленный redExpectation) как достижение гейта red; неправомерный noRed по-прежнему не покрывает гейт (c4). Плюс проверка red-evidence ищет ключ фактов по основному дереву репозитория, чтобы preflight в worktree не падал на ключе. Панель — 0.9.41.",
      "options": [
        "2.8.17",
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
    "artifact": "dist/subagent-workflow-2.8.17.tar.gz — архив из тега v2.8.17",
    "format": "архив+sha256",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "после выпуска развернуть 2.8.17 в оба корня и перегенерировать тень, если в ней остались расхождения"
  ]
}
-->

## Цель

Выпустить 2.8.17 — принятое 0249: конвертация фактов (`spec/scripts/facts-convert.mjs`) зачитывает
подтверждённый осознанный отказ от красного (`verdict: red-noRed`) как достижение гейта red.
Условия зачёта: `risk: low`, `redKind: noRed`, непустая `noRed.reason`, `redExpectation.ok !== false`;
неправомерный noRed остаётся непокрытым гейтом (случай c4). Дополнительно `red-evidence.mjs` ищет
ключ подписи фактов по основному дереву репозитория — preflight красного идёт во временном worktree,
где `~/.wf-keys/<basename>` не существует, и mustPass падал не по делу.

Версия поднимается в VERSION, package.json, README, CHANGELOG, spec/SPEC.md и release.config.json;
панель — 0.9.41.

## Что не входит

1. Перегенерация теней прочих задач — по необходимости после развёртывания.
2. Правка правил noRed (только `risk: low`).
3. Публикация релиза — шаг после приёмки, вне критериев.

## Инварианты

1. Версии согласованы (check-version) и в release.config.json.
2. Панель 0.9.41 не двигается.
3. Предполёт release.mjs проходит для 2.8.17 и отказывает для чужой версии.
4. `shell-write-gate.mjs --selftest` зелёный.

## Границы знания

1. Менять можно только allowedPaths; движок и проверки фиксированы контрактом.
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
| C1 | версии выпуска и панели | 2.8.17|2.8.17|0.9.41|0.9.41|0.9.41 |
| C2 | согласованность файлов версии | VERSION OK: 2.8.17 |
| C3 | предполётная проверка выпуска | preflight: OK |
| C4 | полный регресс пакета | exit 0 |
| C5 | негатив: чужой версии нет | exit 1 |
| C6 | release.config.json описывает этот выпуск | 2.8.17|docs/tasks/0250 |
| C7 | самопроверка набора shell-write-gate | SHELL-WRITE-GATE SELFTEST OK |
<!-- CRITERIA:END -->
