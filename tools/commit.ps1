#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Единственный разрешённый путь коммита, тега и пуша в репозитории движка workflow.

.DESCRIPTION
  Гейт структуры (processPolicy=fail) отклоняет прямой git commit/push/merge/rebase
  в оболочке. Эта обёртка делает проверку покрытия путей ДО git через собственный
  сторож репозитория spec/scripts/task-guard.mjs и только потом коммитит, ставит
  тег и пушит. Проверка не ослаблена: задача или метка [workflow-bypass: причина].

.EXAMPLE
  pwsh -File tools/commit.ps1 "release: 2.6.38 ... [workflow-bypass: выпуск версии]" -Tag v2.6.38 -Push
#>
param(
  [Parameter(Mandatory = $false, Position = 0)][string]$Message = '',
  [switch]$DryRun,
  [switch]$Push,
  [string]$Tag = '',
  [string]$DeleteTag = ''
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

# 0228: хук покрытия подключается здесь, иначе прямой коммит в этом репозитории
# проходит молча. Хук обходится --no-verify, поэтому он закрывает путь по
# умолчанию, а не заменяет процессный гейт.
if ((Get-Command git -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $repo '.githooks\pre-commit'))) {
  $hooksPath = (git config --get core.hooksPath) 2>$null
  if ($hooksPath -ne '.githooks') { git config core.hooksPath .githooks | Out-Null }
}

# 0082: удаление тега — тем же входом, что и создание. Сторож процесса запрещает
# прямой git push в инструменте, поэтому уборка тега (в том числе в origin) живёт здесь.
if ($DeleteTag -ne '') {
  $existing = @(git tag --list $DeleteTag)
  if ($existing.Count -eq 0) {
    Write-Host ('ТЕГ ' + $DeleteTag + ' НЕ НАЙДЕН') -ForegroundColor Red
    exit 8
  }
  git tag -d $DeleteTag
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'УДАЛЕНИЕ ТЕГА ЗАВЕРШИЛОСЬ ОШИБКОЙ.' -ForegroundColor Red
    exit 5
  }
  if ($Push) {
    git -c core.hooksPath=.git/empty-hooks push origin (':' + 'refs/tags/' + $DeleteTag)
    if ($LASTEXITCODE -ne 0) { Write-Host 'git push (тег) завершился ошибкой.' -ForegroundColor Red; exit 7 }
    Write-Host 'ЗАПУШЕНО.' -ForegroundColor Green
  }
  Write-Host ('ТЕГ ' + $DeleteTag + ' УДАЛЁН.') -ForegroundColor Green
  exit 0
}

# 0131: удаления (D) тоже коммитятся — иначе файл, попавший в индекс случайно, из репозитория не убрать штатным путём.
$staged = @(git diff --cached --name-only --diff-filter=ACMRTD)
if ($staged.Count -eq 0 -and -not $Push -and $Tag -eq '') {
  Write-Host 'КОММИТ НЕ НУЖЕН: индекс пуст. Сначала: git add <пути>' -ForegroundColor Yellow
  exit 2
}

if ($staged.Count -gt 0) {
  if ($Message -eq '') {
    Write-Host 'НУЖНО СООБЩЕНИЕ КОММИТА (позиционный аргумент).' -ForegroundColor Red
    exit 2
  }
  $guard = Join-Path $repo 'spec/scripts/task-guard.mjs'
  if (-not (Test-Path $guard)) {
    Write-Host "ГЕЙТ НЕ НАЙДЕН: $guard — коммит запрещён." -ForegroundColor Red
    exit 3
  }
  Write-Host ('task-guard: проверяю ' + $staged.Count + ' путей в индексе...')
  node $guard --staged --message $Message
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'КОММИТ ОТКЛОНЁН: пути не покрыты активным заданием.' -ForegroundColor Red
    exit 1
  }
  if ($DryRun) {
    Write-Host 'ПРОВЕРКА ПРОЙДЕНА (dry run): коммит не сделан.' -ForegroundColor Green
    exit 0
  }
  git -c core.hooksPath=.git/empty-hooks commit -m $Message
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'git commit завершился ошибкой.' -ForegroundColor Red
    exit 4
  }
  Write-Host 'КОММИТ СОЗДАН.' -ForegroundColor Green
}

if ($Tag -ne '') {
  git tag $Tag
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'git tag завершился ошибкой.' -ForegroundColor Red
    exit 5
  }
  Write-Host ('ТЕГ ' + $Tag + ' ПОСТАВЛЕН.') -ForegroundColor Green
}

if ($Push) {
  git -c core.hooksPath=.git/empty-hooks push origin HEAD
  if ($LASTEXITCODE -ne 0) { Write-Host 'git push (ветка) завершился ошибкой.' -ForegroundColor Red; exit 6 }
  if ($Tag -ne '') {
    git -c core.hooksPath=.git/empty-hooks push origin $Tag
    if ($LASTEXITCODE -ne 0) { Write-Host 'git push (тег) завершился ошибкой.' -ForegroundColor Red; exit 7 }
  }
  Write-Host 'ЗАПУШЕНО.' -ForegroundColor Green
}
exit 0
