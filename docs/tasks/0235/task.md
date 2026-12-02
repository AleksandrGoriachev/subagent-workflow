# Задание 0235. POSIX-обёртка коммита (переиздание 0234)

<!-- TASK-META
{
  "id": "0235",
  "version": 1,
  "title": "POSIX-обёртка коммита tools/commit.sh и выбор обёртки по платформе",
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
    "tools/commit.sh",
    "spec/tools/commit.sh",
    "tools/release.mjs",
    "spec/SPEC.md",
    "docs/tasks/0235/**"
  ],
  "protectedPaths": [
    "spec/selftest.mjs",
    "spec/checks/**",
    "docs/tasks/_superseded/0234/**",
    "plugin/**",
    "docs/facts/**",
    "INSTALL.md",
    "VERSION",
    "package.json",
    "CHANGELOG.md"
  ],
  "redAllowDirty": [
    "docs/tasks/0235/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Чем коммитить на POSIX, где pwsh нет",
      "chosen": "Добавить tools/commit.sh — порт tools/commit.ps1 по смыслу (те же проверки, те же коды 2/3/1/4/5/6/7/8, те же флаги --dry-run/--push/--tag/--delete-tag), и spec/tools/commit.sh для развёрнутой копии. Раскладка определяется по расположению task-guard.mjs. Отдельная реализация, а не вызов pwsh: на WSL PowerShell отсутствует, а powershell.exe по UNC блокируется PSSecurityException.",
      "options": [
        "поставить pwsh в WSL",
        "POSIX-порт обёртки",
        "разрешить прямой git commit"
      ],
      "impact": "internal",
      "evidence": {
        "kind": "criterion",
        "ref": "C1"
      },
      "reversible": true
    },
    {
      "id": "D2",
      "class": "mechanical",
      "question": "Как выпуск выбирает обёртку",
      "chosen": "release.mjs: на win32 — pwsh + commit.ps1, иначе sh + commit.sh с флагами --tag/--push. Проверка commit-wrapper.mjs следит, чтобы обе ветки были на месте.",
      "options": [
        "оставить pwsh всегда",
        "выбор по платформе"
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
    "artifact": "tools/commit.sh + spec/tools/commit.sh + ветка платформы в release.mjs",
    "format": "код+проверка",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "выпуск 2.8.11 следующим заданием: версии, CHANGELOG, SPEC, release.config",
    "бит +x в индексе: git update-index --chmod=+x, иначе core.filemode=false теряет его после reset --hard"
  ]
}
-->

## Цель

Харнес переехал на WSL, PowerShell там нет: `tools/commit.ps1` не запускается, прямой
`git commit` политика отклоняет, и цикл «контракт → красный → verify → приёмка → metadata»
нельзя завершить ни одного раза.

Добавляем `tools/commit.sh` — порт `tools/commit.ps1` по смыслу (те же проверки, те же коды
возврата, те же флаги) — и `spec/tools/commit.sh` для развёрнутой копии. `release.mjs`
выбирает обёртку по платформе.

Переиздание: первая попытка (0234) была приостановлена, потому что её контракт менял
защищённую проверку и ломал замок открытого тогда 0233. 0233 принято (кандидат `381a0e6`),
поэтому объём повторяется под новым номером без изменения состава.

## Что не входит

1. Отказ по артефактам задания и по коду исполнителя — это расширение политики, а не порт;
   обсуждается отдельно (defect B письма structure--32: наивное правило ломает финализацию).
2. Правка плагина политики (шаблон `tools/commit.ps1`) — чужая зона.
3. Установка PowerShell в WSL.

## Инварианты

1. Семантика и коды возврата совпадают с `tools/commit.ps1`: 2 — нет сообщения или пустой
   индекс, 3 — сторож не найден, 1 — отказ сторожа, 4 — ошибка коммита, 5 — тег,
   6/7 — пуш ветки/тега, 8 — удаляемый тег не найден.
2. Проверка покрытия не ослаблена: перед коммитом вызывается `task-guard.mjs --staged`.
3. Раскладка (пакет/развёрнутая копия) определяется по расположению сторожа, а не по константе.
4. git берётся из PATH — на WSL и в Windows это разные бинарники.

## Границы знания

1. Менять можно только allowedPaths; проверка обёртки — protectedPaths, её правка входит в контракт.
2. Чужой воркспейс не открываем.

## Среда

Ubuntu 24.04 (WSL2), node 24, /bin/sh (dash), git 2.x. PowerShell отсутствует намеренно.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммит — через обёртку; на POSIX это и есть предмет задания.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | обёртка после init, коммит с меткой, код 2 на пустом индексе, ветка платформы в release.mjs | COMMIT-WRAPPER OK |
| C2 | selftest пакета не сломан | SELFTEST OK |
<!-- CRITERIA:END -->
