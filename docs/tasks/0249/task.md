# Задание 0249. noRed — достижение гейта red в фактах

<!-- TASK-META
{
  "id": "0249",
  "version": 1,
  "title": "Тень движка зачитывает осознанный отказ от красного (noRed)",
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
    "spec/scripts/facts-convert.mjs",
    "docs/tasks/0249/**"
  ],
  "protectedPaths": [
    "spec/checks/red-evidence.mjs",
    "spec/scripts/facts-convert.mjs",
    "spec/selftest.mjs",
    "spec/lib/**",
    "plugin/**",
    "tools/**",
    "docs/facts/**",
    "INSTALL.md",
    "VERSION",
    "package.json",
    "CHANGELOG.md"
  ],
  "redAllowDirty": [
    "docs/tasks/0249/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Почему noRed должен зачитываться тенью",
      "chosen": "Задача 0248 (правка самой проверки, risk=low) прошла приёмку, но тень движка дала rejected: журнал пишет verdict=red-noRed, а конвертация фактов знала только red-proven/passed и ставила exit=1. Гейт red при этом честно закрыт: task-red записал noRed с причиной, verify проверил risk=low. Зачитываю noRed только при risk=low, redKind=noRed, непустой причине и непроваленном redExpectation; во всех остальных случаях — exit=1, как раньше.",
      "options": [
        "оставить расхождение тени",
        "зачитывать подтверждённый noRed"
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
    "artifact": "правка spec/scripts/facts-convert.mjs + случаи c3/c4 в red-evidence.mjs",
    "format": "код+проверка",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "тень 0248 перегенерируется в этом же задании скриптом engine-shadow-run (guard.allow для docs/tasks/0248/engine-shadow.json — операторский путь); selftest подтверждает отсутствие расхождения"
  ]
}
-->

## Цель

На задаче 0248 (правится сама проверка, `risk: low`) приёмка прошла, а независимая тень движка дала
`rejected` — расхождение 7/8 по C5 «гейты без успешного доказательства: red». Причина: журнал
пишет строку `verdict=red-noRed`, а конвертация фактов знает только `red-proven`/`passed` и ставит
`exit=1`. Гейт red закрыт честно: `task-red` записал `noRed` с причиной, `task-verify` проверил
`risk=low` и непустую причину.

Исправление: `red-noRed` зачитывается как достижение только при одновременном выполнении условий —
`risk: low`, `redKind: noRed`, непустая причина `noRed.reason`, `redExpectation.ok !== false`.
Иначе — `exit=1`, как было. Негатив закреплён случаями c4 (risk=medium, пустая причина,
проваленный redExpectation).

## Что не входит

1. Ослабление правила noRed (по-прежнему только `risk: low`).
2. Правка самой тени 0248 сверх перегенерации — не входит.
3. Правка task-red/task-verify — они уже пишут noRed корректно.

## Инварианты

1. noRed зачитывается только при подтверждении всех четырёх условий.
2. Неправомерный noRed остаётся непокрытым гейтом (C5 отказывает).
3. Прежние случаи доказательства красного (c1) не меняются.
4. `selftest` пакета остаётся зелёным.

## Границы знания

1. Менять можно только allowedPaths; проверки — protectedPaths, фиксируются контрактом.
2. Чужой воркспейс не открываем.

## Среда

Ubuntu 24.04 (WSL2), node 24; фикстуры — временные каталоги.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммит — через `tools/commit.sh`.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | noRed зачтен как достижение гейта red | RED-EVIDENCE OK c3 |
| C2 | негатив: неправомерный noRed не зачтен | RED-EVIDENCE OK c4 |
| C3 | прежние случаи доказательства красного | RED-EVIDENCE OK c1 |
| C4 | selftest пакета (до правки — расхождение тени 0248) | SELFTEST OK |
<!-- CRITERIA:END -->
