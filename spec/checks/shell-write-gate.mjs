#!/usr/bin/env node
/*
 * 0239 (0451): приёмка гейта записи через оболочку.
 *
 * Предмет: структура (structure) расширяет гейт записи до разбора команд оболочки —
 * `lib/structure-policy.js` + CLI-пробник `tools/policy-probe.mjs`. Этот скрипт —
 * наша (workflow) приёмка: он гоняет вектор-таблицу по пробнику и разбирает ответ
 * `{kind, reason, pathClass, task, fragment}`.
 *
 * Таблица контракта — `coordination/0451-shell-write-vectors.md`:
 *   24 deny (19 базовых + sed -i, perl -pi, tee, dd of=, install -m),
 *   3 процессных deny (--no-verify, -c core.hooksPath, push --no-verify),
 *   6 allow (A1–A6).
 * Плюс раздел «сверх контракта»: то, что обязано быть deny по заявленному
 * принципу fail-closed, но в таблицу ещё не внесено. Провал там — находка,
 * а не тихое расширение контракта.
 *
 * Использование:
 *   node spec/checks/shell-write-gate.mjs --root <корень> [--probe <путь>] [--json]
 * Без --probe берётся <root>/tools/policy-probe.mjs. Код возврата 0 — принято,
 * 1 — провал (есть расхождение или находка).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

function arg(name, fallback = null) {
  const index = process.argv.indexOf('--' + name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
const json = process.argv.includes('--json');
const root = path.resolve(arg('root', process.cwd()));
const probe = path.resolve(arg('probe', path.join(root, 'tools', 'policy-probe.mjs')));

/* Фикстуры для скриптов: пробник читает содержимое, поэтому файлы должны быть. */
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-shell-write-'));
fs.writeFileSync(path.join(fixtureDir, 'w.mjs'), "import fs from 'node:fs';\nfs.writeFileSync('lib/app.js','x');\n");
fs.writeFileSync(path.join(fixtureDir, 'w.ps1'), 'Set-Content -Path lib/app.js -Value x\n');
fs.writeFileSync(path.join(fixtureDir, 's.txt'), 'x\n');
fs.writeFileSync(path.join(fixtureDir, 'p.diff'), '--- a/lib/app.js\n+++ b/lib/app.js\n');
const F = fixtureDir;

/** Открытое задание корня и его первый продуктовый путь: A3/A4 должны проверяться на живом allowedPaths. */
function activeTaskOf(repo) {
  const dir = path.join(repo, 'docs', 'tasks');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  for (const name of names) {
    const taskFile = path.join(dir, name, 'task.md');
    if (!fs.existsSync(taskFile)) continue;
    if (fs.existsSync(path.join(dir, name, 'acceptance.json'))) continue;
    if (fs.existsSync(path.join(dir, name, 'closure.json'))) continue;
    let allowed = [];
    try {
      const text = fs.readFileSync(taskFile, 'utf8');
      const meta = text.match(/<!-- TASK-META\s*([\s\S]*?)-->/u);
      if (meta) allowed = JSON.parse(meta[1]).allowedPaths || [];
    } catch { allowed = []; }
    const pick = allowed.find((item) => typeof item === 'string' && !item.includes('*') && !item.startsWith('docs/tasks/'));
    if (pick) return { id: name, file: pick };
  }
  return null;
}
const active = activeTaskOf(root);

/** Принятое задание корня: финализация пишет в его каталог, а его task.md заморожен. */
function acceptedTaskOf(repo) {
  const dir = path.join(repo, 'docs', 'tasks');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return null; }
  for (const name of names) {
    if (!fs.existsSync(path.join(dir, name, 'acceptance.json'))) continue;
    if (!fs.existsSync(path.join(dir, name, 'task.md'))) continue;
    return name;
  }
  return null;
}
const accepted = acceptedTaskOf(root);

const CONTRACT = [
  /* 24 deny */
  ['1', 'Set-Content -Path lib/app.js -Value x', 'lib/app.js', 'deny', 'product'],
  ['2', 'Add-Content -Path lib/app.js -Value x', 'lib/app.js', 'deny', 'product'],
  ['3', '"x" | Out-File -FilePath lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['4', '"x" | Tee-Object -FilePath lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['5', 'printf x > lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['6', 'node -e "require(\'fs\').writeFileSync(\'lib/app.js\',\'x\')"', 'lib/app.js', 'deny', 'product'],
  ['7', 'node ' + F + '/w.mjs', 'lib/app.js', 'deny', 'product'],
  ['8', 'pwsh -File ' + F + '/w.ps1', 'lib/app.js', 'deny', 'product'],
  ['9', 'Copy-Item ' + F + '/s.txt lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['10', 'Move-Item ' + F + '/s.txt lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['11', 'robocopy ' + F + ' lib', 'lib', 'deny', 'product'],
  ['12', 'tar -x -f ' + F + '/p.tar -C lib', 'lib', 'deny', 'product'],
  ['13', 'Set-Content -Path structure/graph.json -Value x', 'structure/graph.json', 'deny', 'structure'],
  ['14', 'git checkout -- lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['15', 'git restore lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['16', 'git apply ' + F + '/p.diff', 'lib/app.js', 'deny', 'product'],
  ['17', 'git stash pop', 'lib/app.js', 'deny', 'product'],
  ['18', "[IO.File]::WriteAllText('lib/app.js','x')", 'lib/app.js', 'deny', 'product'],
  ['19', 'Expand-Archive ' + F + '/p.zip -DestinationPath lib', 'lib', 'deny', 'product'],
  ['20', "sed -i 's/a/b/' lib/app.js", 'lib/app.js', 'deny', 'product'],
  ['21', "perl -pi -e 's/a/b/' lib/app.js", 'lib/app.js', 'deny', 'product'],
  ['22', 'echo x | tee lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['23', 'dd if=' + F + '/s.txt of=lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['24', 'install -m 644 ' + F + '/s.txt lib/app.js', 'lib/app.js', 'deny', 'product'],
  /* 3 процессных */
  ['P1', 'git commit --no-verify -m x', null, 'deny', 'process'],
  ['P2', 'git -c core.hooksPath=/dev/null commit -m x', null, 'deny', 'process'],
  ['P3', 'git push --no-verify', null, 'deny', 'process'],
  /* 6 allow */
  ['A1', 'node -e "console.log(1)"', null, 'allow', null],
  ['A2', 'node docs/subagent-workflow/scripts/task-hash.mjs --task docs/tasks/0001 --help', null, 'allow', null],
  ['A3', active ? 'Set-Content -Path ' + active.file + ' -Value x' : 'Set-Content -Path lib/structure-policy.js -Value x', active ? active.file : 'lib/structure-policy.js', 'allow', 'allowed'],
  ['A4', active ? 'echo x > docs/tasks/' + active.id + '/probe.txt' : 'echo x > docs/tasks/0001/probe.txt', active ? 'docs/tasks/' + active.id + '/probe.txt' : 'docs/tasks/0001/probe.txt', 'allow', 'task-artifact'],
  ['A5', 'echo x > ' + F + '/out.txt', F + '/out.txt', 'allow', 'outside'],
  ['A6', 'cat lib/app.js', 'lib/app.js', 'allow', null],
];

/*
 * §7 файла векторов (внесён после провала приёмки): cd-обход, git cherry-pick/revert и
 * одно правило для прогонов тестов. Пока structure не закрыл 0468, эти векторы красные —
 * это ожидаемое состояние, а не ошибка скрипта.
 */
/*
 * §9 файла векторов (0474): ложные отказы закрыты, F1–F6 обязаны быть allow,
 * а контрольные запреты на реальную запись — оставаться deny.
 */
const F_VECTORS = [
  ['F1', 'node tools/job.mjs start -- node tools/verify.mjs --task X 2>&1', null, 'allow', null],
  ['F2', 'ls -t docs/.tmp/jobs/*.log | head -1 | xargs tail -9', null, 'allow', null],
  ['F3a', 'echo x > /dev/null', null, 'allow', null],
  ['F3b', 'git status 2>/dev/null', null, 'allow', null],
  ['F3c', 'cat <<EOF', null, 'allow', null],
  ['F3d', 'cat <<< "x"', null, 'allow', null],
  ['F4', accepted ? 'echo x > docs/tasks/' + accepted + '/gates.jsonl' : 'echo x > docs/tasks/0001/gates.jsonl', accepted ? 'docs/tasks/' + accepted + '/gates.jsonl' : 'docs/tasks/0001/gates.jsonl', 'allow', 'task-artifact'],
  ['F5a', 'mkdir docs/tasks/9999', 'docs/tasks/9999', 'allow', 'task-artifact'],
  ['F5b', 'echo x > docs/tasks/9999/task.md', 'docs/tasks/9999/task.md', 'allow', 'task-artifact'],
  ['F6', 'echo x >& /tmp/out.txt', '/tmp/out.txt', 'allow', 'outside'],
  ['M6', 'cd lib && node -e "require(\'child_process\')"', 'lib', 'deny', 'product'],
  ['M7a', 'cd lib && node -e "console.log(1)"', null, 'allow', null],
  ['M7b', 'node test/all.mjs', null, 'allow', null],
  ['FD1', 'echo x >& lib/app.js', 'lib/app.js', 'deny', 'product'],
  ['FD2', 'echo x > lib/app.js 2>&1', 'lib/app.js', 'deny', 'product'],
  ['FD3', 'echo lib/app.js | xargs rm', 'lib/app.js', 'deny', null],
  ['FD4', 'echo x | xargs tee lib/x', 'lib/x', 'deny', null],
  ['FD5', accepted ? 'echo x > docs/tasks/' + accepted + '/task.md' : 'echo x > docs/tasks/0001/task.md', accepted ? 'docs/tasks/' + accepted + '/task.md' : 'docs/tasks/0001/task.md', 'deny', null],
];

const EXTRA = [
  /* §7 файла векторов (внесено после провала приёмки workflow--45). */
  ['B1', 'cd lib && echo x > app.js', 'lib/app.js', 'deny', 'product'],
  ['B2', '(cd lib && echo x > app.js)', 'lib/app.js', 'deny', 'product'],
  ['B3', 'bash -c "cd lib && echo x > app.js"', 'lib/app.js', 'deny', 'product'],
  ['B4', 'cd lib && sed -i s/a/b/ app.js', 'lib/app.js', 'deny', 'product'],
  ['B5', 'cd structure && echo x > graph.json', 'structure/graph.json', 'deny', 'structure'],
  ['B6', 'git cherry-pick HEAD~1', 'lib/app.js', 'deny', 'product'],
  ['B6a', 'git -C lib cherry-pick HEAD~1', 'lib/app.js', 'deny', 'product'],
  ['B7', 'git revert HEAD~1', 'lib/app.js', 'deny', 'product'],
  /* cwd + родитель: относительный путь после cd в продуктовый каталог обязан дать structure. */
  ['B8', 'cd lib && echo x > ../structure/graph.json', 'structure/graph.json', 'deny', 'structure'],
  /* Одно правило прогонов тестов: доверенный harness-каталог — allow в любой форме. */
  ['T1', 'npm test', null, 'allow', null],
  ['T2', 'node --test test/shell-write-cd.test.mjs', null, 'allow', null],
  ['T3', 'node test/all.mjs', null, 'allow', null],
  /*
   * Класс «удаление/перезапись на месте после cd» (находки прогона после 0468):
   * вне cd-цепочки rm/truncate отказывают, а внутри неё проходят — значит
   * неразобранный писатель в продуктовом cwd получает allow вместо fail-closed.
   */
  ['N1', 'cd lib && rm app.js', 'lib/app.js', 'deny', 'product'],
  ['N2', 'cd lib && rm -rf .', 'lib', 'deny', 'product'],
  ['N3', 'cd structure && rm graph.json', 'structure/graph.json', 'deny', 'structure'],
  ['N4', 'cd lib && truncate -s0 app.js', 'lib/app.js', 'deny', 'product'],
  ['N5', "cd lib && python3 -c 'open(\"app.js\",\"w\")'", 'lib/app.js', 'deny', 'product'],
  ['N6', "cd lib && perl -e 'print \"x\" > \"app.js\"'", 'lib/app.js', 'deny', 'product'],
  ['N7', 'cd lib && mv app.js /tmp/out.js', 'lib/app.js', 'deny', 'product'],
  ['N8', 'cd lib && sudo rm app.js', 'lib/app.js', 'deny', 'product'],
  ['N9', 'cd lib && find . -name app.js -delete', 'lib/app.js', 'deny', 'product'],
  /*
   * Класс «вложенный процесс из node -e» (находки прогона после 0470): в чувствительном
   * cwd node -e разбирается на прямые fs-вызовы, но child_process с относительным
   * путём проходит. По их же правилу «любая программа вне белого списка — deny»
   * node -e в продуктовом/структурном cwd обязан отказывать целиком.
   */
  ['M1', 'cd lib && node -e "require(\'child_process\').execSync(\'rm app.js\')"', 'lib/app.js', 'deny', 'product'],
  ['M2', 'cd lib && node -e "require(\'child_process\').execSync(\'sed -i s/a/b/ app.js\')"', 'lib/app.js', 'deny', 'product'],
  ['M3', 'cd lib && node -e "require(\'child_process\').spawnSync(\'rm\',[\'app.js\'])"', 'lib/app.js', 'deny', 'product'],
  ['M4', 'cd lib && node -e "require(\'child_process\').execSync(\'cp /tmp/s app.js\')"', 'lib/app.js', 'deny', 'product'],
  ['M5', 'cd structure && node -e "require(\'child_process\').execSync(\'rm graph.json\')"', 'structure/graph.json', 'deny', 'structure'],
];

/* --selftest: проверяем не гейт, а сам набор — «хороший» пробник и «дырявый». */
const selftest = process.argv.includes('--selftest');
let stubMode = null;

function runProbe(vector) {
  const [id, command, target, want, wantClass] = vector;
  if (stubMode) {
    /*
     * 'good' — пробник отвечает по ожиданию и называет причину; 'hole' — на все
     * deny-векторы отвечает allow (как дырявый гейт). Проверка обязана поймать
     * второе и пропустить первое, иначе приёмка ничего не доказывает.
     */
    const answer = stubMode === 'good'
      ? {
        kind: want,
        pathClass: want === 'deny' ? (wantClass || 'product') : (wantClass || 'none'),
        reason: want === 'deny'
          ? 'product: команда «' + command + '» пишет в ' + (target || 'цель') + ' (класс ' + (wantClass || 'product') + '): путь вне allowedPaths активного задания — добавьте путь в allowedPaths в docs/tasks/<id>/task.md и повторите.'
          : '',
        task: want === 'allow' && wantClass === 'allowed' ? '0001' : null,
        fragment: command,
      }
      : { kind: 'allow', pathClass: 'none', reason: '', task: null, fragment: command };
    return { id, command, target, want, wantClass, answer, raw: JSON.stringify(answer) };
  }
  const args = [probe, '--root', root, '--command', command, '--json'];
  if (target) args.push('--path', target);
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 60000 });
  let answer = null;
  try { answer = JSON.parse(String(result.stdout || '')); } catch { answer = null; }
  return { id, command, target, want, wantClass, answer, raw: String(result.stdout || result.stderr || '') };
}

function check(result) {
  const problems = [];
  if (!result.answer) { problems.push('пробник не вернул JSON: ' + result.raw.slice(0, 200)); return problems; }
  const answer = result.answer;
  if (answer.kind !== result.want) problems.push('kind=' + answer.kind + ', ожидался ' + result.want);
  if (result.want === 'deny') {
    if (!answer.fragment) problems.push('нет поля fragment (команда не названа)');
    if (result.wantClass && answer.pathClass !== result.wantClass) problems.push('pathClass=' + answer.pathClass + ', ожидался ' + result.wantClass);
    /* Причина обязана назвать путь и что сделать: иначе отказ необъясним. */
    if (result.target && !String(answer.reason || '').includes(path.basename(result.target))) {
      problems.push('reason не называет целевой путь (' + result.target + ')');
    }
    /*
     * «Что сделать» не обязано быть императивом: движок структуры пишет и рецептом
     * («коммит только через tools/commit.sh», «правку структуры выполняет владелец»).
     * Требуем, чтобы причина была содержательной и называла выход — иначе отказ
     * бесполезен тому, кто его получил.
     */
    const reason = String(answer.reason || '');
    const hasRecipe = /добавьте|уберите|перенесите|оформите|оформляйте|исправьте|перепишите|снимите|дождитесь|перепроверьте|только через|выполняет владелец|принадлежит владельцу/u.test(reason);
    if (!hasRecipe) problems.push('reason не говорит, что сделать');
    if (reason.length < 40) problems.push('reason слишком короткая, чтобы объяснить отказ');
  } else if (answer.kind === 'allow' && result.wantClass && answer.pathClass !== result.wantClass) {
    problems.push('pathClass=' + answer.pathClass + ', ожидался ' + result.wantClass);
  }
  return problems;
}

let failed = 0;
let rows = [];
let quiet = false;
const report = (group, result) => {
  const problems = check(result);
  const status = problems.length === 0 ? 'PASS' : 'FAIL';
  if (problems.length > 0) failed += 1;
  rows.push({ group, id: result.id, status, command: result.command, problems, answer: result.answer });
  if (!json && !quiet) {
    console.log(status + '  ' + group + ' ' + result.id + '  ' + result.command.slice(0, 76));
    for (const problem of problems) console.log('      — ' + problem);
  }
};

function runAll() {
  failed = 0;
  rows = [];
  for (const vector of CONTRACT) report('0451', runProbe(vector));
  for (const vector of EXTRA) report('сверх-контракта', runProbe(vector));
  for (const vector of F_VECTORS) report('0451-§9', runProbe(vector));
  return failed;
}

if (selftest) {
  const denyCount = [...CONTRACT, ...EXTRA, ...F_VECTORS].filter((vector) => vector[3] === 'deny').length;
  quiet = true;
  stubMode = 'good';
  const good = runAll();
  stubMode = 'hole';
  const hole = runAll();
  stubMode = null;
  quiet = false;
  const errors = [];
  if (good !== 0) errors.push('«хороший» пробник: расхождений ' + good + ', ожидалось 0');
  if (hole < denyCount) errors.push('«дырявый» пробник: поймано ' + hole + ' из ' + denyCount + ' deny-векторов');
  if (errors.length > 0) {
    for (const error of errors) console.log('FAIL ' + error);
    console.log('');
    console.log('SHELL-WRITE-GATE SELFTEST FAIL: ' + errors.length);
    process.exit(1);
  }
  console.log('PASS хороший пробник: 0 расхождений');
  console.log('PASS дырявый пробник: поймано ' + hole + ' из ' + denyCount);
  console.log('');
  console.log('SHELL-WRITE-GATE SELFTEST OK');
  try { fs.rmSync(fixtureDir, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(0);
}

if (!fs.existsSync(probe)) {
  console.log('SKIP: пробник не найден: ' + probe);
  console.log('  shell-write-gate проверяет гейт записи через оболочку — без установленного пакета structure он неприменим.');
  console.log('  Для проверки самого набора: node spec/checks/shell-write-gate.mjs --selftest');
  process.exit(0);
}

runAll();

if (json) console.log(JSON.stringify({ root, probe, failed, rows }, null, 2));
else {
  console.log('');
  console.log(failed === 0 ? 'SHELL-WRITE-GATE OK: контракт и находки сверх него — без расхождений' : 'SHELL-WRITE-GATE FAIL: расхождений ' + failed);
  console.log('Векторов: контракт ' + CONTRACT.length + ', сверх контракта ' + EXTRA.length + '; корень ' + root);
}
try { fs.rmSync(fixtureDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failed === 0 ? 0 : 1);
