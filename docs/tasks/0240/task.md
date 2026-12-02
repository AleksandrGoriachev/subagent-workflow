# Задание 0240. Хук commit-msg вместо pre-commit

<!-- TASK-META
{
  "id": "0240",
  "version": 1,
  "title": "Покрытие при прямом коммите проверяет commit-msg, а не pre-commit",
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
    ".githooks/**",
    "spec/SPEC.md",
    "docs/tasks/0240/**"
  ],
  "protectedPaths": [
    "spec/selftest.mjs",
    "spec/checks/**",
    "plugin/**",
    "tools/**",
    "docs/facts/**",
    "INSTALL.md",
    "VERSION",
    "package.json",
    "CHANGELOG.md"
  ],
  "redAllowDirty": [
    "docs/tasks/0240/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Какой хук проверяет покрытие при прямом коммите",
      "chosen": "commit-msg: git передаёт ему путь к файлу сообщения (текст -m уже в нём), поэтому метка обхода видна. pre-commit для этого не годится и удаляется: git пишет COMMIT_EDITMSG после него, и хук читал сообщение предыдущего коммита — непокрытый путь проходил (дефект 0228, поймано живым прогоном).",
      "options": [
        "оставить pre-commit и читать COMMIT_EDITMSG",
        "commit-msg с путём к сообщению"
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
    "artifact": ".githooks/commit-msg + правка SPEC; pre-commit удалён",
    "format": "код+проверка",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "обёртка коммита выставляет core.hooksPath=.githooks (commit.sh это делает), хук доезжает до развёрнутых копий",
    "проверить на живой фиксации: metadata-коммит с меткой обхода проходит, непокрытый путь без метки — отказ"
  ]
}
-->

## Цель

Покрытие путей при прямом `git commit` должен проверять хук, который получает сообщение коммита
корректно. `pre-commit` читает `.git/COMMIT_EDITMSG`, а git пишет этот файл ПОСЛЕ `pre-commit`;
на живом прогоне хук читал сообщение предыдущего коммита (с меткой обхода), и непокрытый путь
проходил молча. `commit-msg` получает путь к файлу сообщения аргументом (`$1`) — текст `-m` уже в нём.

Задание переиздаёт 0231 (то закрыто без приёмки): правка та же, но контракт оформлен заново и
проверяется критерием.

## Что не входит

1. Отказ по артефактам задания в самом хуке — это `task-guard`, он не меняется.
2. Правка обёрток коммита (`commit.ps1`/`commit.sh`) — они уже выставляют `core.hooksPath`.
3. Хуки развёрнутых копий — они доезжают копированием `spec/hooks`, отдельной правки нет.

## Инварианты

1. Непокрытый путь без метки обхода — отказ хука, коммит не создаётся.
2. Метка `[workflow-bypass: …]` в сообщении — допуск.
3. Сообщение берётся из файла, который передал git, а не из `COMMIT_EDITMSG`.
4. `pre-commit`, читающий устаревшее сообщение, удалён: хук, который всё пропускает, хуже отсутствующего.
5. Проверка `commit-msg.mjs` падает на старом дереве и проходит на новом.

## Границы знания

1. Менять можно только allowedPaths; проверки — protectedPaths, они фиксируются контрактом.
2. Чужой воркспейс не открываем.

## Среда

Ubuntu 24.04 (WSL2), node 24, git 2.43, /bin/sh (dash).

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммит — через `tools/commit.sh`; пути задания покрыты allowedPaths.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | покрытие проверяет commit-msg | COMMIT-MSG OK |
| C2 | selftest пакета | SELFTEST OK |
<!-- CRITERIA:END -->
