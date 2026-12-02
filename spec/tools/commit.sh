#!/bin/sh
# tools/commit.sh — единственный разрешённый путь коммита на POSIX (WSL/Linux/macOS).
#
# Пара к tools/commit.ps1: тот же штатный путь, те же коды возврата и та же
# финальная операция git. На WSL PowerShell нет, а прямой git commit политика
# отклоняет (enforcement.processPolicy) — без POSIX-обёртки цикл встаёт.
#
# Раскладки две, определяются по расположению сторожа:
#   пакет:        <repo>/tools/commit.sh        + <repo>/spec/scripts/task-guard.mjs
#   развёрнутая:  <repo>/docs/subagent-workflow/tools/commit.sh
#                                              + <repo>/docs/subagent-workflow/scripts/task-guard.mjs
#
# Коды возврата — как у .ps1:
#   2 — нет сообщения или пустой индекс;  3 — сторож не найден;
#   1 — отказ сторожа (пути не покрыты);   4 — git commit завершился ошибкой;
#   5 — git tag / git tag -d завершился ошибкой;  6 — git push (ветка);
#   7 — git push (тег);  8 — удаляемый тег не найден.
#
# Пример:
#   sh tools/commit.sh "task 0234: POSIX-обёртка (metadata)"
#   tools/commit.sh "release: 2.9.0 ..." --tag v2.9.0 --push
set -u

MSG=''
DRY_RUN=0
PUSH=0
TAG=''
DELETE_TAG=''

# Первый необязательный позиционный аргумент — сообщение (как -Message в .ps1),
# затем флаги в любом порядке.
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --push) PUSH=1; shift ;;
    --tag) TAG=${2:-}; shift 2 ;;
    --delete-tag) DELETE_TAG=${2:-}; shift 2 ;;
    --) shift; while [ "$#" -gt 0 ]; do MSG=$1; shift; done ;;
    -*) echo "НЕИЗВЕСТНЫЙ ФЛАГ: $1"; echo 'Флаги: --dry-run, --push, --tag <имя>, --delete-tag <имя>'; exit 2 ;;
    *) if [ -z "$MSG" ]; then MSG=$1; else echo "ЛИШНИЙ АРГУМЕНТ: $1"; exit 2; fi; shift ;;
  esac
done

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || {
  echo 'НЕ НАЙДЕН КАТАЛОГ ОБЁРТКИ.'; exit 1
}

# Раскладка: развёрнутая копия (сторож в ../scripts) или пакет (сторож в ../../spec/scripts).
if [ -f "$SCRIPT_DIR/../scripts/task-guard.mjs" ]; then
  ENGINE_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
  REPO=$(CDPATH= cd -- "$ENGINE_DIR/../.." && pwd)
  GUARD="$ENGINE_DIR/scripts/task-guard.mjs"
elif [ -f "$SCRIPT_DIR/../spec/scripts/task-guard.mjs" ]; then
  REPO=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
  GUARD="$REPO/spec/scripts/task-guard.mjs"
else
  echo "ГЕЙТ НЕ НАЙДЕН: task-guard.mjs рядом с $SCRIPT_DIR — коммит запрещён (нельзя проверить покрытие заданием)."
  echo 'Что сделать: восстановите движок (workflow init) или проверьте путь вручную.'
  exit 3
fi

cd "$REPO" || {
  echo "НЕ УДАЛОСЬ ПЕРЕЙТИ В КОРЕНЬ РЕПОЗИТОРИЯ: $REPO"; exit 1
}

# 0228: хук покрытия подключается здесь, иначе прямой коммит в этом репозитории
# проходит молча. Хук обходится --no-verify, поэтому он закрывает путь по умолчанию.
if [ -f "$REPO/.githooks/pre-commit" ] || [ -f "$REPO/.githooks/commit-msg" ]; then
  if [ "$(git config --get core.hooksPath 2>/dev/null)" != '.githooks' ]; then
    git config core.hooksPath .githooks >/dev/null 2>&1
  fi
fi

# 0082: удаление тега — тем же входом, что и создание: сторож процесса запрещает
# прямой git push в инструменте, поэтому уборка тега живёт здесь.
if [ -n "$DELETE_TAG" ]; then
  if [ -z "$(git tag --list "$DELETE_TAG")" ]; then
    echo "ТЕГ $DELETE_TAG НЕ НАЙДЕН"
    exit 8
  fi
  if ! git tag -d "$DELETE_TAG"; then
    echo 'УДАЛЕНИЕ ТЕГА ЗАВЕРШИЛОСЬ ОШИБКОЙ.'
    exit 5
  fi
  if [ "$PUSH" -eq 1 ]; then
    if ! git -c core.hooksPath=.git/empty-hooks push origin ":refs/tags/$DELETE_TAG"; then
      echo 'git push (тег) завершился ошибкой.'
      exit 7
    fi
    echo 'ЗАПУШЕНО.'
  fi
  echo "ТЕГ $DELETE_TAG УДАЛЁН."
  exit 0
fi

# 0131: удаления (D) тоже коммитятся — иначе случайно попавший в индекс файл не убрать.
staged=$(git diff --cached --name-only --diff-filter=ACMRTD) || {
  echo 'ГИТ: не удалось прочитать индекс.'; exit 4
}
staged_count=0
if [ -n "$staged" ]; then staged_count=$(printf '%s\n' "$staged" | grep -c .); fi

if [ "$staged_count" -eq 0 ] && [ "$PUSH" -eq 0 ] && [ -z "$TAG" ]; then
  echo 'КОММИТ НЕ НУЖЕН: индекс пуст. Сначала: git add <пути>'
  exit 2
fi

if [ "$staged_count" -gt 0 ]; then
  if [ -z "$(printf '%s' "$MSG" | tr -d '[:space:]')" ]; then
    echo 'НУЖНО СООБЩЕНИЕ КОММИТА (первый аргумент).'
    echo 'Что сделать: sh tools/commit.sh "task 00NN: что изменено (metadata)"'
    exit 2
  fi
  echo "task-guard: проверяю $staged_count путей в индексе..."
  if ! node "$GUARD" --staged --message "$MSG"; then
    echo ''
    echo 'КОММИТ ОТКЛОНЁН: пути не покрыты активным заданием.'
    echo 'Что сделать (одно из):'
    echo '  1) оформить задание docs/tasks/00NN с allowedPaths на эти пути;'
    echo '  2) осознанная метка в сообщении: "текст [workflow-bypass: причина]" — останется в аудите;'
    echo '  3) добавить путь в guard.allow в docs/subagent-workflow/workflow.config.json (правит заказчик).'
    exit 1
  fi
  if [ "$DRY_RUN" -eq 1 ]; then
    echo 'ПРОВЕРКА ПРОЙДЕНА (dry run): коммит не сделан.'
    exit 0
  fi
  if ! git -c core.hooksPath=.git/empty-hooks commit -m "$MSG"; then
    echo 'git commit завершился ошибкой.'
    exit 4
  fi
  echo 'КОММИТ СОЗДАН.'
fi

if [ -n "$TAG" ]; then
  if ! git tag "$TAG"; then
    echo 'git tag завершился ошибкой.'
    exit 5
  fi
  echo "ТЕГ $TAG ПОСТАВЛЕН."
fi

if [ "$PUSH" -eq 1 ]; then
  if ! git -c core.hooksPath=.git/empty-hooks push origin HEAD; then
    echo 'git push (ветка) завершился ошибкой.'
    exit 6
  fi
  if [ -n "$TAG" ]; then
    if ! git -c core.hooksPath=.git/empty-hooks push origin "$TAG"; then
      echo 'git push (тег) завершился ошибкой.'
      exit 7
    fi
  fi
  echo 'ЗАПУШЕНО.'
fi
exit 0
