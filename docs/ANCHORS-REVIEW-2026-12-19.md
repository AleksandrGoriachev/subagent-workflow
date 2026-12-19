# Переоценка якорей 2.8.26 — 2026-12-19

Повод: с подтверждения 18.11.2026 (2.6.82) вышло 61 релиз и прошло больше 30 дней; `anchor-freshness` контура
даёт WARN по возрасту/релизам для A1–A14. Контур на переоценке: движок **2.8.26** (панель **0.9.45**),
DSH **0.3.0-rc.3**. Проектный набор воркспейса P1–P3 перепроверен тем же прогоном.

## 1. Прогоны (исполнением, не чтением)

| Якорь | Проверка | Команда | Результат |
| --- | --- | --- | --- |
| A1 | guard-acceptance | `node spec/checks/guard-acceptance.mjs --all` | exit 0 (bypassOnPush PASS) |
| A2 | task-lint, relock-policy | `node spec/checks/relock-policy.mjs c1`; `c2` | RELOCK OK c1, c2 |
| A3 | model-source, release-check | `node spec/checks/model-source.mjs` | OK c1–c4 |
| A4 | release-check c4 | `cd plugin && node --test test/release-check.test.mjs` | tests 6, pass 6, fail 0 |
| A5 | gates-journal, relock-policy | `node spec/checks/gates-journal.mjs c1`; `c2` | GATES OK c1, c2 |
| A6 | network-contract, outgoing-headers | `cd plugin && node --test test/network-contract.test.mjs`; `node spec/checks/outgoing-headers.mjs` | tests 4/4; outgoing-headers OK |
| A7 | процедура (semi) | — | WC-69 не реализован; общий модуль движка в 0267–0272 не менялся; правки клиентских фрагментов 0270 (04-helpers/05-view/08-board/09-board-detail/99-tail) покрыты полным набором 60 файлов/383 теста (fail 0), но перечень вызывающих в отчёте не приводился — замечание к практике; статус `semi` сохранён |
| A8 | процедура разбора дефекта (semi) | случай 0.9.44 → 0272 | Дубль заголовка «Workflow» в General Settings найден Playwright-прогоном; проверка 0272 C1 красная на 0.9.44 и зелёная после фикса; постоянного гейта в наборе нет — замечание; статус `semi` сохранён |
| A9 | release-publish, release-smoke | выпуски `v2.8.25` (id 488481188) и `v2.8.26` (id 488489254): `release.mjs release` | сборка → черновик → приёмка → публикация; `SMOKE-v2.8.26.json` в релизе |
| A10 | журнал exchange-decisions | разбор 13 `partial` (19.12, `workflow--200`) | три состояния различаются: delivered/partial/error; `check-exchange --turn` — открытых заявок 0; ответы с Session |
| A11 | report-honesty | отчёты 0270–0272, приёмки судей, tester-1 19.12 | границы прогонов названы; визуальный дефект 0.9.44 назван и исправлен в 0.9.45; ложных «проверено» нет |
| A12 | job-runner | `node spec/checks/job-runner.mjs c1`…`c5` | JOBRUN OK c1–c5 |
| A13 | stopline-accept | `tools/stopline-accept.mjs` | инструмент на месте (рабочий прогон на чужом HEAD в этой сессии не заявляется) |
| A14 | role-binding | `cd plugin && node --test test/c11-role-binding.test.mjs` | tests 4, pass 4, fail 0 |
| P1 | closure-accounting | из `default-workspace`: `node subagent-workflow-v2/spec/checks/closure-accounting.mjs` | OK c1–c7 |
| P2 | job-runner c4 | из `default-workspace`: `node subagent-workflow-v2/spec/checks/job-runner.mjs c4` | JOBRUN OK c4 |
| P3 | acceptance-record | из `default-workspace`: `node subagent-workflow-v2/spec/checks/acceptance-record.mjs` | ACCEPTANCE RECORD OK |

## 2. Что изменено

- Контур A1–A14: `confirmed.version = 2.8.26`, `confirmed.date = 2026-12-19`; тексты claim/check/status/owner не
  менялись. A7 и A8 — `semi`, с замечаниями к практике в таблице выше.
- Проектный набор P1–P3 (`default-workspace/docs/anchors.json`): `confirmedVersion = 2.8.26`,
  `confirmedAt = 2026-12-19`; `proof` перепроверены командами из таблицы, текст не менялся.
- `docs/ANCHORS.md` — добавлена строка о последней переоценке.
- Черновики утверждений обновлены (`anchors.approval.draft.json` в обоих наборах): новые `hash`/`bytes`,
  `at: null`, `signature: null`.

## 3. Подписи (владелец, не агент)

- контур: `docs/anchors.json` — sha256 `af1ed0ae7b86c0330feca74c8415005b2fcc224b51bcbd6f5d90d7c504fbbd07`, 8098 байт; требуется подпись владельца в
  `docs/anchors.approval.json` (кнопка «Утвердить якоря» в панели → слой «контур», или ключ `human-user`).
- проект: `default-workspace/docs/anchors.json` — sha256 `503b7441d377ac340c36b94c550ea1402a3d3739f7d76c90f06f4473f54db600`, 3049 байт; требуется подпись
  владельца в `default-workspace/docs/anchors.approval.json` (панель → слой «проект»).
- До подписи `anchor-freshness` (контур) и `anchor-freshness --project` красные по утверждению (hash не
  совпадает) — это ожидаемое состояние; после подписи прогнать обе проверки и закоммитить.

## 4. Подписи получены (владелец, human-user)

- Контур: `docs/anchors.approval.json` — hash `af1ed0ae7b86c0330feca74c8415005b2fcc224b51bcbd6f5d90d7c504fbbd07`
  (8098 байт), keyId `human-user`, `at 2026-12-19T21:16:13.233Z`, fingerprint `556312a6aeef0ad5`;
  `anchor-freshness --repo subagent-workflow-v2` — **OK, exit 0, без WARN**.
- Проект: `default-workspace/docs/anchors.approval.json` — hash
  `503b7441d377ac340c36b94c550ea1402a3d3739f7d76c90f06f4473f54db600` (3049 байт), keyId `human-user`,
  `at 2026-12-19T21:24:23.432Z`, fingerprint `556312a6aeef0ad5`; `anchor-freshness --project default-workspace` —
  **OK, exit 0** («проектные якоря утверждены (3)»).
- Обе проверки после подписи зелёные; изменения закоммичены (движок — `anchors: переоценка 19.12 подписана…`,
  воркспейс — `якоря: переоценка 19.12 — P1–P3…`).
