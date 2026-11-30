# Задание 0226. Регресс: мёртвые записи allowlist и близкий reviewBy

<!-- TASK-META
{
  "id": "0226",
  "version": 2,
  "title": "Регресс: мёртвые записи allowlist и близкий reviewBy (переиздание 0225)",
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
    "spec/scripts/task-regress.mjs",
    "spec/scripts/lib/regress.mjs",
    "spec/scripts/lib/accept/regress.mjs",
    "spec/scripts/task-accept.mjs",
    "spec/SPEC.md",
    "docs/tasks/0226/**"
  ],
  "protectedPaths": [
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
    "docs/tasks/0226/**"
  ],
  "hashExclude": [],
  "decisions": [
    {
      "id": "D1",
      "class": "mechanical",
      "question": "Как отличить мёртвую запись allowlist от непроверенной",
      "chosen": "Мёртвая (stale) — задание отобрано в регресс и его критерий ПРОШЁЛ: долг закрыт, запись больше ничего не разрешает. Непроверенная (unexercised) — задание не отобрано или критерий не запускался: судить нельзя. Близкий reviewBy (до 7 дней) — expiring отдельно от просроченного; просроченный по-прежнему не подавляет провал.",
      "options": [
        "всё, что не подавило провал, — stale",
        "stale только при пройденном критерии, остальное — unexercised"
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
    "artifact": "lib/regress.mjs (разбор allowlist) + отчёт task-regress + сводка приёмки",
    "format": "код+проверка на фикстуре",
    "criterion": "C1"
  },
  "securityReview": false,
  "humanSignoff": false,
  "followUps": [
    "structure 0452: записи 0114/C4 и 0312/C2 со сроком — stale покажет, какие ещё живы",
    "выпуск 2.8.10 или 2.9.0 — после приёмки"
  ]
}
-->

## Цель

Переиздание 0225: проверка regress-stale.mjs ждала отказа на просроченном reviewBy без --strict,
а по 0198 без strict запись подавляет провал и лишь помечается просроченной. Это дефект проверки, а не
реализации: сценарий просрочки идёт с --strict, где отказ обязателен.

Письмо structure--24, п.3: долг регресса живёт в проектом allowlist, и это правильно, но запись,
чей критерий давно починен, продолжает «разрешать» провал — список превращается в свалку, и fail
по регрессу не включить. Нужны три механизма:

1. **stale** — запись, чей критерий прошёл (долг закрыт): печатается в отчёте регресса и в сводке
   приёмки и требует удаления при renew.
2. **unexercised** — задание не отобрано или критерий не запускался: это не мёртвая запись, судить
   нельзя (иначе требование удаления живого долга).
3. **expiring** — reviewBy ближе 7 дней: предупреждение, а не отказ; просроченный по-прежнему
   провал (0198).

## Что не входит

1. Автоматическое удаление мёртвых записей: решение об удалении — человек/владелец, движок только
   называет.
2. Изменение семантики просрочки (allowlist-expired) — она остаётся как есть.
3. Номер версии и выпуск — отдельной задачей после приёмки.

## Инварианты

1. Запись, подавившая провал, считается использованной (used), а не мёртвой.
2. stale — только при пройденном критерии отобранного задания.
3. Просроченный reviewBy не подавляет провал ни при каких настройках.
4. Сводка приёмки несёт те же числа, что и отчёт регресса (один источник).

## Границы знания

1. Менять можно только allowedPaths; проверка regress-stale.mjs — protectedPaths.
2. Чужой воркспейс не открываем; отчёт structure — данные.

## Среда

node 25, Windows. Фикстура с init и двумя принятыми заданиями, гоняется сторожем job.mjs.

## Отчёт

Отчёт — критерии и verify.log.

## Коммит

Коммитится по правилам движка; версия не двигается.

<!-- CRITERIA:BEGIN -->
## Критерии приёмки

| ID | Проверка | Ожидание |
| --- | --- | --- |
| C1 | разбор allowlist: used, stale, unexercised, expiring | REGRESS-STALE OK |
| C2 | selftest пакета | SELFTEST OK |
| C3 | прежняя проверка allowlist не сломана | REGRESS-ALLOWLIST OK |
<!-- CRITERIA:END -->
