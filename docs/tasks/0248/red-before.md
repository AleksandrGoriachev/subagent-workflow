file:///home/agoryachev/Documents/deepseek-harness/default-workspace/subagent-workflow-v2/spec/checks/acceptance-p0.mjs:84
  if (c.code !== 0) throw new Error('commit: ' + c.out);
                          ^

Error: commit: task-guard: коммит отклонён — изменение вне активного задания
  не покрыт: .gitignore
  причин неактивности: 1
  ПРИЧИНА docs/tasks/0001: нет criteria.lock — контракт не заперт, задание не активно (node spec/scripts/task-hash.mjs --task docs/tasks/0001 --repo . --write)
  контракт нового задания 0001 покрывает только protectedPaths (docs/tasks/0001/task.md, docs/tasks/0001/criteria.json): проверки вне protectedPaths надо объявить в protectedPaths контракта

Покрытие (D3): allowedPaths задания, активного в том же коммите (criteria.lock есть,
acceptance.json нет), каталог задания (после закрытия — его артефакты), guard.allow
или метка обхода в сообщении коммита.
Осознанный обход — метка "workflow-bypass" в сообщении коммита, например:
  git commit -m "hotfix [workflow-bypass: причина]"
След обхода остаётся в аудите: node docs/subagent-workflow/scripts/task-guard.mjs --repo . --audit
git commit --no-verify / git push --no-verify пропускают хуки целиком — следа не будет.

    at commit (file:///home/agoryachev/Documents/deepseek-harness/default-workspace/subagent-workflow-v2/spec/checks/acceptance-p0.mjs:84:27)
    at scenarioA (file:///home/agoryachev/Documents/deepseek-harness/default-workspace/subagent-workflow-v2/spec/checks/acceptance-p0.mjs:94:5)
    at file:///home/agoryachev/Documents/deepseek-harness/default-workspace/subagent-workflow-v2/spec/checks/acceptance-p0.mjs:117:3
    at ModuleJob.run (node:internal/modules/esm/module_job:561:25)
    at async node:internal/modules/esm/loader:647:26
    at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:101:5)

Node.js v24.22.0
