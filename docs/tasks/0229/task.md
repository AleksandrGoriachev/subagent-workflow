# Задание 0229. Хук покрытия: сообщение из commit-msg

<!-- TASK-META
{
  "id": "0229",
  "version": 1,
  "title": "Хук покрытия: сообщение берётся из commit-msg, а не из COMMIT_EDITMSG",
  "risk": "medium",
  "created": "2026-12-01",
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
    ".githooks/**",
    "tools/commit.ps1",
    "spec/SPEC.md",
    "docs/tasks/0229/**"
  ],
  "protectedPaths": [
    "spec/checks/**",
    "spec/scripts/**",
    "plugin/**",
    "docs/facts/**",
    "INSTALL.md",
    "VERSION",
    "package.json",
    "CHANGELOG.md"
  ],
  "redAllowDirty": [
    "docs/tasks/0229/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Каким хуком проверять покрытие с меткой обхода",
      "chosen": "commit-msg: git передаёт ему путь к файлу сообщения, текст -m уже там. pre-commit не годится — git пишет COMMIT_EDITMSG после него, хук читал сообщение предыдущего коммита (живой прогон: коммит без метки прошёл). pre-commit удаляется: ложная защита хуже отсутствующей.",
      "options": [
        "pre-commit с COMMIT_EDITMSG",
        "commit-msg",
        "оба хука"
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
    "artifact": ".githooks/commit-msg вместо pre-commit + проверка commit-msg",
    "format": "код+проверка на стенде",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "structure 0451: обход записи оболочкой — их зона",
    "граница хука: --no-verify снимает и commit-msg (сказано в SPEC)"
  ]
}
-->

## Цель

0228 добавил pre-commit, который читал `.git/COMMIT_EDITMSG`. Живой прогон показал, что хук
пропускал всё: git пишет сообщение в этот файл ПОСЛЕ pre-commit, поэтому читалось сообщение
предыдущего коммита — с меткой `[workflow-bypass: ...]`, и непокрытый путь проходил.

Теперь покрытие проверяет `commit-msg`: он получает путь к файлу сообщения, где текст уже есть.
`pre-commit` удаляется — ложная защита хуже отсутствующей.

## Что не входит

1. Защита от осознанного обхода: `--no-verify` снимает любой хук; это сказано в SPEC.
2. Перенос репозитория под гейтованный корень.

## Инварианты

1. Без метки обхода непокрытый путь отклоняется и называется.
2. С меткой `[workflow-bypass: ...]` — допускается (штатная финализация заданий).
3. Хук не читает устаревшие файлы: только переданный git-ом файл сообщения.

## Границы знания

1. Менять можно только allowedPaths; проверка `commit-msg.mjs` — protectedPaths.
2. Чужой воркспейс не открываем.

## Среда

node 25, Windows, git для Windows (sh). Стенд — временный репозиторий.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммитится через tools/commit.ps1; версия не двигается.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | commit-msg, поведение, стенд, отсутствие pre-commit | COMMIT-MSG OK |
| C2 | selftest пакета | SELFTEST OK |
<!-- CRITERIA:END -->
