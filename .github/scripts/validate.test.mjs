// Tests for the validator. Each one builds a small repository in a scratch
// folder, breaks it in one way and checks that the validator says so.
//
//   node --test .github/scripts/validate.test.mjs
//
// bash, dash, shellcheck, pwsh and git are used when they are installed. A test
// that needs a missing one is skipped, except on CI, where all must be there.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatProblem, validate } from './validate.mjs';
import { findBatchBlockProblems } from './validate/batch.mjs';
import { checkScriptConfig } from './validate/script-json.mjs';
import { checkShellFile } from './validate/shell.mjs';

const VALIDATOR = fileURLToPath(new URL('./validate.mjs', import.meta.url));

const installed = (program, args) => spawnSync(program, args, { stdio: 'ignore' }).error?.code !== 'ENOENT';
const HAVE = {
  bash: installed('bash', ['-c', ':']),
  dash: installed('dash', ['-c', ':']),
  shellcheck: installed('shellcheck', ['--version']),
  pwsh: installed('pwsh', ['-NoLogo', '-NoProfile', '-Command', 'exit 0']),
  git: installed('git', ['--version']),
};
// The reason to skip a test, or false when everything it needs is installed.
const without = (...programs) => {
  const missing = programs.filter((program) => !HAVE[program]);
  return missing.length > 0 && `${missing.join(', ')} not installed`;
};

const scratch = [];
after(() => {
  for (const folder of scratch) fs.rmSync(folder, { recursive: true, force: true });
});
const scratchFolder = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-test-'));
  scratch.push(folder);
  return folder;
};

// Starts the validator as a program. On GitHub Actions it writes its problems
// in another form and adds to the summary page of the run, so both variables
// are taken away unless the test sets them: the tests must behave the same
// everywhere, and must not write into the summary of the run they are part of.
const runValidator = (args, env = {}) => {
  const clean = { ...process.env, ...env };
  for (const name of ['GITHUB_ACTIONS', 'GITHUB_STEP_SUMMARY']) if (!(name in env)) delete clean[name];
  return spawnSync(process.execPath, [VALIDATOR, ...args], { encoding: 'utf8', env: clean });
};

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const config = (changes = {}) => ({
  Name: 'Restart Application',
  Description: 'Restart an application by process name and path',
  Colour: 2,
  Weight: 10,
  Confirmation: true,
  Enabled: true,
  Platforms: { Windows: 'windows.bat', macOS: 'macos.sh', Linux: 'linux.sh' },
  Arguments: { Windows: '', macOS: '', Linux: '' },
  Timeout: 15000,
  Icon: 'arrow-repeat',
  ConsoleFilter: { Mode: 'none', Pattern: '', Strip: false },
  ...changes,
});
const SHELL = '#!/bin/sh\nset -eu\n\necho "Restarting"\n';
const BATCH = '@echo off\r\necho Restarting\r\nexit /b 0\r\n';

// A small repository that is right in every respect. `changes` maps a path to
// its new content, or to null to leave the file out.
function repository(changes = {}) {
  const files = {
    'README.md': '# Sample scripts\n',
    '.gitignore': '.DS_Store\n',
    '.github/workflows/validate.yml': 'name: Validate\n',
    'AppRestart/Script.json': json(config()),
    'AppRestart/windows.bat': BATCH,
    'AppRestart/macos.sh': SHELL,
    'AppRestart/linux.sh': SHELL,
    'OpenWebsite/Script.json': json(config({ Name: 'Open Website' })),
    'OpenWebsite/windows.bat': BATCH,
    'OpenWebsite/macos.sh': SHELL,
    'OpenWebsite/linux.sh': SHELL,
    ...changes,
  };
  const root = scratchFolder();
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
}

// What the validator says about a repository changed as given, one line each.
const problemsOf = (changes, options = {}) =>
  validate({ root: repository(changes), ...options }).problems.map(formatProblem);

// The lines must all be about `file`, and one of them must match.
function assertReports(lines, file, pattern) {
  assert.ok(lines.some((line) => line.startsWith(`${file}: `) && pattern.test(line)), `no line about ${file} matches ${pattern}:\n${lines.join('\n')}`);
  assert.deepEqual(lines.filter((line) => !line.startsWith(`${file}: `)), []);
}

test('on CI every program the validator uses is installed', { skip: !process.env.CI && 'not on CI' }, () => {
  assert.deepEqual(Object.keys(HAVE).filter((program) => !HAVE[program]), []);
});

describe('what belongs where', () => {
  test('a correct repository has no problems', () => {
    const result = validate({ root: repository() });
    assert.deepEqual(result.problems, []);
    assert.equal(result.scripts, 2);
  });

  test('files outside script folders are ignored, as Servers ignore them', () => {
    const lines = problemsOf({
      LICENSE: 'MIT\n',
      'package.json': '{}\n',
      '.gitattributes': '*.bat -text\n',
      '.github/scripts/validate.mjs': '// not a script\n',
      '.github/scripts/fixtures/Broken/Script.json': '{ not json',
      '.vscode/settings.json': '{}\n',
    });
    assert.deepEqual(lines, []);
  });

  test('a Script.json directly inside a folder that is not a script', () => {
    assert.deepEqual(problemsOf({ '.github/Script.json': json(config({ Name: 'Oops' })) }), [
      '.github/Script.json: makes every Server list ".github" as a sample script and download every file in it; only script folders may hold a Script.json',
    ]);
  });

  test('a top-level folder without a Script.json', () => {
    assert.deepEqual(problemsOf({ 'Tools/notes.txt': 'x\n' }), [
      'Tools/Script.json: is missing; without it no Server lists this script',
    ]);
  });

  test('a Script.json under another spelling', () => {
    const lines = problemsOf({
      'OpenWebsite/Script.json': null,
      'OpenWebsite/script.json': json(config({ Name: 'Open Website' })),
    });
    assert.equal(lines.length, 1);
    assertReports(lines, 'OpenWebsite/script.json', /must be spelt exactly "Script\.json"/);
  });

  test('a folder name that is not a safe id', () => {
    const lines = problemsOf({
      'Open Website/Script.json': json(config({ Name: 'Other' })),
      'Open Website/windows.bat': BATCH,
      'Open Website/macos.sh': SHELL,
      'Open Website/linux.sh': SHELL,
    });
    assert.deepEqual(lines, [
      'Open Website: a script folder name may only use letters, digits, dash and underscore (64 at most)',
    ]);
  });

  test('a file that Script.json does not name', () => {
    const lines = problemsOf({ 'AppRestart/notes.txt': 'x\n' });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/notes.txt', /is not named in Script\.json, yet every Server would download it/);
  });

  test('a hidden file in a script folder', () => {
    const lines = problemsOf({ 'AppRestart/.DS_Store': 'x' });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/.DS_Store', /is not a name a script file may have/);
  });

  test('a file in a sub-folder', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/lib/helper.sh': SHELL }), [
      'AppRestart/lib/helper.sh: is in a sub-folder; the files of a script sit directly in its folder',
    ]);
  });

  test('a symbolic link', { skip: process.platform === 'win32' && 'needs rights on Windows' }, () => {
    const root = repository({ 'AppRestart/linux.sh': null });
    fs.symlinkSync('macos.sh', path.join(root, 'AppRestart/linux.sh'));
    assert.deepEqual(validate({ root }).problems.map(formatProblem), [
      'AppRestart/linux.sh: is a symbolic link; Servers would not get the file it points to',
    ]);
  });

  test('an empty file', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': '' }), ['AppRestart/linux.sh: is empty']);
  });

  test('a file far larger than a script', () => {
    const lines = problemsOf({ 'AppRestart/linux.sh': `${SHELL}${'# padding\n'.repeat(30000)}` });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/linux.sh', /is 3000\d\d bytes; every Server downloads and keeps every file/);
  });

  test('a name Windows keeps for a device', () => {
    const lines = problemsOf({
      'AppRestart/Script.json': json(config({ Platforms: { Windows: 'con.bat', macOS: 'macos.sh', Linux: 'linux.sh' } })),
      'AppRestart/windows.bat': null,
      'AppRestart/con.bat': BATCH,
    });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/con.bat', /is not a name a script file may have/);
  });

  test('two scripts with the same name', () => {
    assert.deepEqual(problemsOf({ 'OpenWebsite/Script.json': json(config({ Name: 'restart application' })) }), [
      'OpenWebsite/Script.json: "Name" "restart application" is already used by AppRestart/Script.json; users could not tell the two apart',
    ]);
  });
});

describe('Script.json', () => {
  test('not valid JSON', () => {
    const lines = problemsOf({ 'AppRestart/Script.json': '{ "Name": "Restart Application", }' });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/Script.json', /is not valid JSON, so Servers skip the whole script/);
  });

  test('a byte-order mark', () => {
    const lines = problemsOf({ 'AppRestart/Script.json': `\uFEFF${json(config())}` });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/Script.json', /starts with a byte-order mark, which is not valid JSON/);
  });

  test('not UTF-8', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/Script.json': Buffer.from([0x7b, 0xff, 0x7d]) }), [
      'AppRestart/Script.json: is not valid UTF-8 text',
    ]);
  });

  test('something other than an object', () => {
    for (const text of ['[]', 'null', '"text"', '5']) {
      const lines = problemsOf({ 'AppRestart/Script.json': text });
      assert.equal(lines.length, 1, text);
      assertReports(lines, 'AppRestart/Script.json', /must hold one JSON object/);
    }
  });

  // Each of these is a file that a Server would quietly repair or rewrite.
  const FAULTS = [
    [{ Name: undefined }, /"Name" is missing/],
    [{ Name: '   ' }, /"Name" must be text that is not empty/],
    [{ Name: ' Restart ' }, /"Name" must be one line with no spaces at either end/],
    [{ Description: 5 }, /"Description" must be text/],
    [{ Colour: 8 }, /"Colour" must be a whole number from 0 to 7, found 8/],
    [{ Colour: '2' }, /"Colour" must be a whole number from 0 to 7, found "2"/],
    [{ Icon: 'bi-play' }, /"Icon" must be a Bootstrap icon name/],
    [{ Icon: 'Play' }, /"Icon" must be a Bootstrap icon name/],
    [{ Icon: undefined }, /"Icon" is missing/],
    [{ Weight: '10' }, /"Weight" must be a number, found "10"/],
    [{ Confirmation: 'true' }, /"Confirmation" must be true or false/],
    [{ Enabled: 1 }, /"Enabled" must be true or false/],
    [{ Timeout: 4999 }, /"Timeout" must be a whole number of milliseconds, 5000 or more, found 4999/],
    [{ Timeout: '15000' }, /"Timeout" must be a whole number of milliseconds/],
    [{ Timeout: undefined }, /"Timeout" is missing/],
    [{ Timout: 15000 }, /"Timout" is not a key any Server reads \(is it misspelt\?\)/],
    [{ Path: 'run.bat' }, /"Path" is from the old format/],
    [{ Platforms: 'windows.bat' }, /"Platforms" must be an object/],
    [{ Platforms: { Windows: 'windows.bat', macOS: 'macos.sh' } }, /"Platforms\.Linux" must be text/],
    [{ Platforms: { Windows: 'windows.bat', macOS: 'macos.sh', Linux: null } }, /"Platforms\.Linux" must be text/],
    [{ Platforms: { Windows: 'windows.bat', macOS: 'macos.sh', Linux: 'linux.sh', RPM: 'rpm.sh' } }, /"Platforms\.RPM" is not a platform/],
    [{ Platforms: { Windows: './windows.bat', macOS: 'macos.sh', Linux: 'linux.sh' } }, /"Platforms\.Windows" must be the plain name of a file/],
    [{ Platforms: { Windows: 'windows.bat', macOS: 'macos.sh', Linux: 'bin/linux.sh' } }, /"Platforms\.Linux" must be the plain name of a file/],
    [{ Platforms: { Windows: '', macOS: '', Linux: '' } }, /"Platforms" names no file at all/],
    [{ Platforms: { Windows: 'windows.bat', macOS: 'macos.zsh', Linux: 'linux.sh' } }, /"Platforms\.macOS" is "macos\.zsh", but on macOS only \.sh files are started the same way/],
    [{ Platforms: { Windows: 'windows.bat', macOS: 'macos.sh', Linux: 'linux' } }, /"Platforms\.Linux" is "linux", but on Linux only \.sh files/],
    [{ Platforms: { Windows: 'windows.bat', macOS: 'macos.sh', Linux: 'linux.py' } }, /"Platforms\.Linux" is "linux\.py"/],
    [{ Platforms: { Windows: 'windows.exe', macOS: 'macos.sh', Linux: 'linux.sh' } }, /"Platforms\.Windows" is "windows\.exe", but on Windows only \.bat, \.cmd, \.ps1 files/],
    [{ Platforms: { Windows: 'windows.sh', macOS: 'macos.sh', Linux: 'linux.sh' } }, /"Platforms\.Windows" is "windows\.sh"/],
    [{ Arguments: { Windows: ' /s', macOS: '', Linux: '' } }, /"Arguments\.Windows" must not start or end with a space/],
    [{ Arguments: { Windows: '', macOS: '' } }, /"Arguments\.Linux" must be text/],
    [{ ConsoleFilter: undefined }, /"ConsoleFilter" is missing/],
    [{ ConsoleFilter: { Mode: 'Regex', Pattern: '', Strip: false } }, /"ConsoleFilter\.Mode" must be one of none, startsWith, includes, regex, found "Regex"/],
    [{ ConsoleFilter: { Mode: 'regex', Pattern: '(', Strip: false } }, /"ConsoleFilter\.Pattern" is not a valid regular expression/],
    [{ ConsoleFilter: { Mode: 'includes', Pattern: ' x', Strip: false } }, /"ConsoleFilter\.Pattern" must be text with no spaces at either end/],
    [{ ConsoleFilter: { Mode: 'none', Pattern: '', Strip: 'false' } }, /"ConsoleFilter\.Strip" must be true or false/],
    [{ ConsoleFilter: { Mode: 'none', Pattern: '', Strip: false, Colour: 1 } }, /"ConsoleFilter\.Colour" is not a key any Server reads/],
    [{ ConfirmationStyle: 'Standard' }, /"ConfirmationStyle" may only be "Critical", found "Standard"/],
    [{ ConfirmationStyle: 'Critical', Confirmation: false }, /"ConfirmationStyle" needs "Confirmation": true/],
    [{ Elevated: false }, /"Elevated" may only be true, found false/],
  ];
  for (const [change, pattern] of FAULTS) {
    test(`one fault: ${JSON.stringify(change, (key, value) => (value === undefined ? 'left out' : value))}`, () => {
      const changed = config(change);
      for (const key of Object.keys(changed)) if (changed[key] === undefined) delete changed[key];
      const problems = checkScriptConfig(changed);
      assert.equal(problems.length, 1, problems.join('\n'));
      assert.match(problems[0], pattern);
    });
  }

  test('the optional keys in their only form', () => {
    assert.deepEqual(checkScriptConfig(config({ ConfirmationStyle: 'Critical', Elevated: true })), []);
  });

  test('a regular expression filter that works', () => {
    assert.deepEqual(checkScriptConfig(config({ ConsoleFilter: { Mode: 'regex', Pattern: '^STATUS: (.+)$', Strip: true } })), []);
  });

  test('a script for one platform only', () => {
    const lines = problemsOf({
      'AppRestart/Script.json': json(config({ Platforms: { Windows: 'windows.bat', macOS: '', Linux: '' } })),
      'AppRestart/macos.sh': null,
      'AppRestart/linux.sh': null,
    });
    assert.deepEqual(lines, []);
  });

  test('a file it names that is not there', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': null }), [
      'AppRestart/Script.json: "Platforms.Linux" names "linux.sh", which is not in the folder',
    ]);
  });

  test('a file it names in the wrong case', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': null, 'AppRestart/Linux.sh': SHELL }), [
      'AppRestart/Script.json: "Platforms.Linux" says "linux.sh" but the file is called "Linux.sh"; upper and lower case must match',
    ]);
  });
});

describe('shell scripts', () => {
  // One line, although dash, bash and shellcheck would each complain about
  // every line of such a file.
  test('Windows line endings', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': SHELL.replace(/\n/g, '\r\n') }), [
      'AppRestart/linux.sh: line 1: has Windows line endings (CR) on 4 lines; /bin/sh needs LF only',
    ]);
  });

  test('one stray CR', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': SHELL.replace('set -eu\n', 'set -eu\r\n') }), [
      'AppRestart/linux.sh: line 2: has Windows line endings (CR) on 1 line; /bin/sh needs LF only',
    ]);
  });

  for (const first of ['#!/usr/bin/env bash', '#!/bin/bash', '#!/bin/sh -e', '#! /bin/sh', 'set -eu']) {
    test(`a first line that is not #!/bin/sh: ${first}`, () => {
      const lines = problemsOf({ 'AppRestart/linux.sh': `${first}\necho "Restarting"\n` });
      assert.equal(lines.length, 1, lines.join('\n'));
      assertReports(lines, 'AppRestart/linux.sh', /line 1: the first line must be "#!\/bin\/sh": the Client starts every \.sh file with \/bin\/sh/);
    });
  }

  test('the other spelling of the first line', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': '#!/usr/bin/env sh\nset -eu\necho "Restarting"\n' }), []);
  });

  for (const line of ['set -euo pipefail', 'set -o pipefail', '  set -eo pipefail # strict', 'if true; then set -o pipefail; fi', 'true && set -o pipefail']) {
    test(`pipefail: ${line.trim()}`, () => {
      const problems = checkShellFile(Buffer.from(`#!/bin/sh\n${line}\necho ok\n`));
      assert.equal(problems.length, 1);
      assert.equal(problems[0].line, 2);
      assert.match(problems[0].message, /"set -o pipefail" is not known to every \/bin\/sh/);
    });
  }

  test('the word pipefail where it does no harm', () => {
    const text = '#!/bin/sh\n# set -o pipefail would be nice\necho "set -o pipefail"\necho set -o pipefail\n';
    assert.deepEqual(checkShellFile(Buffer.from(text)), []);
  });

  test('a byte-order mark', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': `\uFEFF${SHELL}` }), [
      'AppRestart/linux.sh: starts with a byte-order mark; /bin/sh would try to run it as a command',
    ]);
  });

  test('UTF-16', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/linux.sh': Buffer.from(`\uFEFF${SHELL}`, 'utf16le') }), [
      'AppRestart/linux.sh: is not a text file (it holds NUL bytes)',
    ]);
  });

  const UNCLOSED = '#!/bin/sh\nif true; then\n  echo "never closed"\n';

  // dash, bash and shellcheck would all report it; the first one is enough.
  test('a syntax error is reported once', { skip: without('bash', 'dash', 'shellcheck') }, () => {
    const lines = problemsOf({ 'AppRestart/linux.sh': UNCLOSED });
    assert.equal(lines.length, 1, lines.join('\n'));
    assertReports(lines, 'AppRestart/linux.sh', /line 4: dash \(the \/bin\/sh of Debian and Ubuntu\) cannot read it: .*end of file unexpected/);
  });

  test('a syntax error on a machine without dash', { skip: without('bash') }, () => {
    // A PATH that holds bash and nothing else.
    const only = scratchFolder();
    const bash = process.env.PATH.split(path.delimiter).map((folder) => path.join(folder, 'bash')).find((file) => fs.existsSync(file));
    fs.symlinkSync(bash, path.join(only, 'bash'));
    const root = repository({ 'AppRestart/linux.sh': UNCLOSED });
    const result = runValidator(['--root', root], { PATH: only });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /^AppRestart\/linux\.sh: line 4: bash run as sh \(the \/bin\/sh of macOS\) cannot read it: syntax error: unexpected end of file$/m);
    assert.match(result.stdout, /^skipped: dash is not installed, so 4 shell scripts were not checked with it$/m);
  });

  // "select" is an ordinary word to dash and a reserved one to bash.
  test('a script that dash reads and bash does not', { skip: without('bash', 'dash') }, () => {
    const lines = problemsOf({ 'AppRestart/macos.sh': '#!/bin/sh\nset -eu\nselect() {\n  echo "chosen"\n}\nselect\n' });
    assert.equal(lines.length, 1, lines.join('\n'));
    assertReports(lines, 'AppRestart/macos.sh', /line 3: bash run as sh \(the \/bin\/sh of macOS\) cannot read it: /);
  });

  test('[[ ]], which dash does not have, found by shellcheck', { skip: without('shellcheck') }, () => {
    const lines = problemsOf({ 'AppRestart/linux.sh': '#!/bin/sh\nset -eu\nif [[ -d /tmp ]]; then\n  echo "yes"\nfi\n' });
    assert.equal(lines.length, 1, lines.join('\n'));
    assertReports(lines, 'AppRestart/linux.sh', /line 3: shellcheck SC3010: /);
  });

  test('a script for macOS is held to the same rules', { skip: without('shellcheck') }, () => {
    const lines = problemsOf({ 'AppRestart/macos.sh': '#!/bin/sh\nset -eu\nif [[ -d /tmp ]]; then\n  echo "yes"\nfi\n' });
    assert.equal(lines.length, 1, lines.join('\n'));
    assertReports(lines, 'AppRestart/macos.sh', /line 3: shellcheck SC3010: /);
  });

  test('a bash array, which dash cannot read at all', { skip: without('dash') }, () => {
    const lines = problemsOf({ 'AppRestart/linux.sh': '#!/bin/sh\nset -eu\nitems=(one two)\necho "${items[0]}"\n' });
    assert.equal(lines.length, 1, lines.join('\n'));
    assertReports(lines, 'AppRestart/linux.sh', /line 3: dash \(the \/bin\/sh of Debian and Ubuntu\) cannot read it: /);
  });
});

// What cmd.exe did with each of these on Windows 11 (build 26200), run as
// "cmd.exe /c file" with "@echo off" before and "echo END" after:
//   runs          it ran to the end as written
//   stops         cmd stopped with "... was unexpected at this time." (exit
//                 code 255), or ran nothing at all
//   runs wrongly  it ran to the end, but a bracket in the text ended a block
//                 early: lines meant to be inside ran unconditionally, or the
//                 text lost its bracket
//   stops unseen  cmd stopped, and the validator cannot know: the bracket is
//                 inside a variable
// The numbers are the lines the validator must point at.
const BATCH_CASES = [
  ['runs', [], ['if 1==1 (', '  echo inside', ')']],
  ['stops', [2], ['if 1==1 (', '  echo text (with brackets).', ')']],
  ['stops', [2], ['if 1==2 (', '  echo text (with brackets).', ')']],
  ['runs', [], ['if 1==1 (', '  echo text (with brackets^).', ')']],
  ['runs', [], ['if 1==1 (', '  echo text ^(with brackets^).', ')']],
  ['runs', [], ['if 1==1 (', '  echo "text (with brackets)."', ')']],
  ['runs', [], ['echo text (with brackets).']],
  ['runs', [], ['if 1==1 (', '  echo a', '  echo b)']],
  ['runs', [], ['if 1==2 (', '  echo a', ') else (', '  echo b', ')']],
  ['runs', [], ['if 1==2 (', '  echo a', ') else if 1==1 (', '  echo b', ') else (', '  echo c', ')']],
  ['runs', [], ['if 1==1 (echo yes) else (echo no)']],
  ['stops', [1], ['if 1==1 (echo yes (really). & echo more)']],
  ['stops', [1], ['if 1==1 (echo yes (really))']],
  ['runs', [], ['for %%i in (1 2) do (', '  echo item %%i', ')']],
  ['stops', [2], ['for %%i in (1 2) do (', '  echo item %%i (x).', ')']],
  ['runs', [], ['for /f "delims=" %%a in (\'echo hi 2^>nul\') do echo got %%a']],
  ['runs', [], ['for /l %%I in (1,1,3) do echo n %%I']],
  ['runs', [], ['for %%i in (', '  a', '  b', ') do echo item %%i']],
  ['runs', [], ['if 1==1 (', '  if 2==2 (', '    echo deep', '  )', ')']],
  ['stops', [3], ['if 1==1 (', '  if 2==2 (', '    echo deep (x).', '  )', ')']],
  ['runs', [], ['ver >nul && (', '  echo matched', ')']],
  ['runs', [], ['ver >nul || (', '  echo failed', ')']],
  ['stops', [2], ['ver >nul && (', '  echo matched (x).', ')']],
  ['runs wrongly', [4], ['if 1==1 (', '  set X=(a)', '  echo after', ')']],
  ['runs', [], ['if 1==1 (', '  set "X=(a)"', '  echo after', ')']],
  ['runs', [], ['if 1==1 (', '  rem note (x)', '  echo after', ')']],
  ['runs', [], ['if 1==1 (', '  rem note x)', '  echo after', ')']],
  ['runs', [], ['(', '  echo a', '  echo b', ') > nul']],
  ['runs', [], ['(', '  echo a', '  echo b', ') > nul 2>&1']],
  ['stops', [3], ['if 1==1 (', '  echo a', ') foo']],
  ['runs wrongly', [2], ['echo a', ')']],
  ['stops', [1], ['if 1==1 (', '  echo a']],
  ['runs', [], ['if exist "C:\\Program Files (x86)\\nothing-here" (', '  echo exists', ') else (', '  echo missing', ')']],
  ['runs', [], ['if not defined ST_NO_SUCH_VAR (', '  echo undefined (as expected^)', ')']],
  ['stops', [3], ['ver >nul', 'if errorlevel 1 (', '  echo Failed to stop it (may require elevation).', '  exit /b 1', ')']],
  ['runs', [], ['ver >nul', 'if errorlevel 1 (', '  echo Failed to stop it (may require elevation^).', '  exit /b 1', ')']],
  ['runs wrongly', [3], ['if /i "abc"=="ABC" (', '  echo same (ci)', ')']],
  ['runs', [], ['if 1 equ 1 (', '  echo eq (x^)', ')']],
  ['runs', [], ['if "a" == "a" (', '  echo spaced', ')']],
  ['runs', [], ['if 1==1 (', '  echo(', '  echo after', ')']],
  ['runs', [], ['if 1==1 (', '  echo.', '  echo after', ')']],
  ['runs', [], ['echo one ^', 'two']],
  ['runs', [], ['if 1==1 (if 2==2 (echo both) else (echo second-no)) else (echo first-no)']],
  ['stops', [2], ['if 1==1 (', '  echo a & echo b (c).', ')']],
  ['runs', [], ['if 1==1 (', '  echo a (b^) | findstr a', ')']],
  ['runs', [], ['if 1==1 (', '  echo "x)"', ')']],
  ['stops unseen', [], ['set "MSG=text (x)."', 'if 1==1 (', '  echo %MSG%', ')']],
  ['runs', [], ['setlocal EnableDelayedExpansion', 'set "MSG=text (x)."', 'if 1==1 (', '  echo !MSG!', ')']],
  ['stops', [1], ['if 1==2 (echo a) else (echo b (c).)']],
  ['runs', [], ['if 1==2 (', '  echo a) else (', '  echo b', ')']],
  ['runs', [], ['echo a ^) b']],
  ['runs', [], ['for %%i in (a b) do if %%i==a (echo is-a (yes^)) else (echo not-a)']],
  ['runs', [], ['@(echo a & echo b)']],
  ['runs', [], ['if 1==2 (', '  echo never', '  exit /b 7', ')']],
  ['runs', [], ['goto :next', 'echo skipped', ':next', 'echo landed']],
  ['runs', [], ['for /l %%I in (1,1,3) do (', '  if %%I==2 goto :out', '  echo n %%I', ')', ':out']],
  ['stops', [2, 5], ['if 1==1 (', '  echo one (a).', ')', 'if 1==1 (', '  echo two (b).', ')']],
  ['runs', [], ['if 1==1 (if 2==2 (if 3==3 (echo deep)))']],
  ['runs', [], ['if cmdextversion 1 (', '  echo ext (ok^)', ')']],
  ['runs', [], [':: a comment (with brackets)', 'echo after']],
  ['runs', [], ['if 1==1 (', '  echo "https://example.com/?a=1&b=(2)"', ')']],
  ['runs', [], ['if 1==1 (', '  echo quiet >nul 2>&1', '  echo loud (x^)', ')']],
  ['stops', [4], ['if 1==2 (', '  echo a', ') else if 1==1 (', '  echo b (c).', ')']],
];

describe('batch files', () => {
  test('LF line endings', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/windows.bat': BATCH.replace(/\r\n/g, '\n') }), [
      'AppRestart/windows.bat: line 1: 3 of 3 lines end with LF only; batch files need Windows line endings (CR LF) on every line',
    ]);
  });

  test('one LF line among CR LF lines', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/windows.bat': '@echo off\r\necho one\necho two\r\n' }), [
      'AppRestart/windows.bat: line 2: 1 of 3 lines end with LF only; batch files need Windows line endings (CR LF) on every line',
    ]);
  });

  test('a CR on its own', () => {
    assert.deepEqual(problemsOf({ 'AppRestart/windows.bat': '@echo off\r\necho one\recho two\r\n' }), [
      'AppRestart/windows.bat: line 2: has a CR that is not followed by LF; batch files need CR LF line endings',
    ]);
  });

  test('a .cmd file follows the same rules', () => {
    const lines = problemsOf({
      'AppRestart/Script.json': json(config({ Platforms: { Windows: 'windows.cmd', macOS: 'macos.sh', Linux: 'linux.sh' } })),
      'AppRestart/windows.bat': null,
      'AppRestart/windows.cmd': '@echo off\necho Restarting\n',
    });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/windows.cmd', /2 of 2 lines end with LF only/);
  });

  test('a character outside ASCII', () => {
    const lines = problemsOf({ 'AppRestart/windows.bat': Buffer.from('@echo off\r\necho caf\u00e9\r\n', 'utf8') });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/windows.bat', /line 2: holds a character outside plain ASCII/);
  });

  test('a byte-order mark', () => {
    const lines = problemsOf({ 'AppRestart/windows.bat': `\uFEFF${BATCH}` });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/windows.bat', /starts with a byte-order mark; cmd\.exe would read it as part of the first command/);
  });

  test('UTF-16', () => {
    const lines = problemsOf({ 'AppRestart/windows.bat': Buffer.from(`\uFEFF${BATCH}`, 'utf16le') });
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/windows.bat', /is not plain text/);
  });

  test('a bracket in the text of an echo, inside a block', () => {
    const broken = '@echo off\r\nnet stop Spooler\r\nif errorlevel 1 (\r\n  echo Failed to stop it (may require elevation).\r\n  exit /b 1\r\n)\r\necho Stopped.\r\n';
    assert.deepEqual(problemsOf({ 'AppRestart/windows.bat': broken }), [
      'AppRestart/windows.bat: line 4: the ")" before "." closes the ( ) block opened on line 3, and cmd.exe then stops the whole script with "was unexpected at this time."; write ^) for a bracket that is only text',
    ]);
    assert.deepEqual(problemsOf({ 'AppRestart/windows.bat': broken.replace('elevation)', 'elevation^)') }), []);
  });

  for (const [did, lines, script] of BATCH_CASES) {
    test(`cmd.exe ${did}: ${script.join(' / ')}`, () => {
      assert.deepEqual(findBatchBlockProblems(script.join('\r\n')).map((problem) => problem.line), lines);
      // Whatever cmd ran as written is left alone, and the rest is reported.
      assert.equal(lines.length === 0, did === 'runs' || did === 'stops unseen');
    });
  }
});

describe('PowerShell scripts', () => {
  const withScript = (content) => ({
    'AppRestart/Script.json': json(config({ Platforms: { Windows: 'windows.ps1', macOS: 'macos.sh', Linux: 'linux.sh' } })),
    'AppRestart/windows.bat': null,
    'AppRestart/windows.ps1': content,
  });

  test('a script Windows PowerShell 5.1 can read', { skip: without('pwsh') }, () => {
    const script = 'param([string]$Name = "notepad")\nGet-Process | ? { $_.Name -eq $Name } | % { $_.Id }\nif ($?) { Write-Output "Why? Because." }\n';
    assert.deepEqual(problemsOf(withScript(script), { requireTools: true }), []);
  });

  test('a syntax error', { skip: without('pwsh') }, () => {
    const lines = problemsOf(withScript('if ($true) {\n  Write-Output "never closed"\n'));
    assertReports(lines, 'AppRestart/windows.ps1', /line 1: Windows PowerShell 5\.1 cannot read it: Missing closing '}'/);
  });

  // Each of these runs in PowerShell 7 and is a syntax error in 5.1, as the
  // 5.1 parser on Windows 11 confirmed.
  const NEW_SYNTAX = [
    ['$a = $true ? "yes" : "no"', /the "a \? b : c" operator \(PowerShell 7 only\)/],
    ['Write-Output "one" && Write-Output "two"', /the "&&" and "\|\|" operators \(PowerShell 7 only\)/],
    ['Write-Output "one" || Write-Output "two"', /the "&&" and "\|\|" operators \(PowerShell 7 only\)/],
    ['$a = $null ?? "fallback"', /the "\?\?" operator \(PowerShell 7 only\)/],
    ['$a = $null\n$a ??= "fallback"', /line 2: .*the "\?\?=" operator \(PowerShell 7 only\)/],
    ['$a = $null\n$b = ${a}?.Length', /line 2: .*the "\?\." operator \(PowerShell 7 only\)/],
    ['$a = $null\n$b = ${a}?[0]', /line 2: .*the "\?\[" operator \(PowerShell 7 only\)/],
    ['Start-Sleep -Seconds 1 &', /a "&" at the end of a command \(PowerShell 7 only\)/],
    ['function Test-It { [CmdletBinding()] param() process { "p" } clean { "c" } }', /a "clean" block \(PowerShell 7 only\)/],
  ];
  for (const [script, pattern] of NEW_SYNTAX) {
    test(`syntax that only PowerShell 7 has: ${script.replace(/\n/g, ' / ')}`, { skip: without('pwsh') }, () => {
      const lines = problemsOf(withScript(`${script}\n`));
      assert.equal(lines.length, 1, lines.join('\n'));
      assertReports(lines, 'AppRestart/windows.ps1', pattern);
    });
  }

  test('characters outside ASCII without a byte-order mark', () => {
    const lines = problemsOf(withScript(Buffer.from('Write-Output "caf\u00e9"\n', 'utf8')));
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/windows.ps1', /holds characters outside plain ASCII but no UTF-8 byte-order mark/);
  });

  test('characters outside ASCII with a byte-order mark', () => {
    assert.deepEqual(problemsOf(withScript(Buffer.from('\uFEFFWrite-Output "caf\u00e9"\n', 'utf8'))), []);
  });

  test('UTF-16', () => {
    const lines = problemsOf(withScript(Buffer.from('\uFEFFWrite-Output "x"\r\n', 'utf16le')));
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/windows.ps1', /is not UTF-8 text/);
  });
});

describe('a commit is checked byte for byte', { skip: without('git') }, () => {
  // git with the settings of this machine left out, so the tests behave the
  // same everywhere.
  const git = (root, ...args) => {
    const result = spawnSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_SYSTEM: os.devNull },
    });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const committed = (changes) => {
    const root = repository(changes);
    git(root, 'init', '--quiet');
    git(root, 'add', '--all');
    git(root, 'commit', '--quiet', '--message', 'Test');
    return root;
  };
  const linesOf = (root, options) => validate({ root, ...options }).problems.map(formatProblem);

  test('line endings that git changes between the commit and the disk', () => {
    // With this rule git stores LF and writes CR LF to disk: the files on disk
    // look right, and what a Server would download is not.
    const root = committed({ '.gitattributes': '*.bat text eol=crlf\n' });
    assert.deepEqual(linesOf(root), []);
    assert.deepEqual(linesOf(root, { commit: 'HEAD' }), [
      'AppRestart/windows.bat: line 1: 3 of 3 lines end with LF only; batch files need Windows line endings (CR LF) on every line',
      'OpenWebsite/windows.bat: line 1: 3 of 3 lines end with LF only; batch files need Windows line endings (CR LF) on every line',
    ]);
  });

  test('a rule that keeps git from changing line endings', () => {
    const root = committed({ '.gitattributes': '*.bat -text\n*.sh text eol=lf\n' });
    assert.deepEqual(linesOf(root, { commit: 'HEAD' }), []);
  });

  const CRLF_SHELL = SHELL.replace(/\n/g, '\r\n');
  const CRLF_REPORT = 'AppRestart/linux.sh: line 1: has Windows line endings (CR) on 4 lines; /bin/sh needs LF only';

  test('a shell script committed with Windows line endings', () => {
    const root = committed({ 'AppRestart/linux.sh': CRLF_SHELL });
    assert.deepEqual(linesOf(root, { commit: 'HEAD' }), [CRLF_REPORT]);
  });

  test('with "*.sh text eol=lf" git stores LF, so only the file on disk is wrong', () => {
    const root = committed({ '.gitattributes': '*.sh text eol=lf\n', 'AppRestart/linux.sh': CRLF_SHELL });
    assert.deepEqual(linesOf(root), [CRLF_REPORT]);
    assert.deepEqual(linesOf(root, { commit: 'HEAD' }), []);
  });

  test('a symbolic link', () => {
    const root = committed();
    const target = spawnSync('git', ['-C', root, 'hash-object', '-w', '--stdin'], { input: 'macos.sh', encoding: 'utf8' }).stdout.trim();
    git(root, 'update-index', '--cacheinfo', `120000,${target},AppRestart/linux.sh`);
    git(root, 'commit', '--quiet', '--message', 'Link');
    assert.deepEqual(linesOf(root, { commit: 'HEAD' }), [
      'AppRestart/linux.sh: is a symbolic link; Servers would not get the file it points to',
    ]);
  });

  test('two files whose names differ only in case', () => {
    const root = committed();
    const blob = git(root, 'hash-object', '-w', 'AppRestart/linux.sh');
    git(root, 'update-index', '--add', '--cacheinfo', `100644,${blob},AppRestart/LINUX.SH`);
    git(root, 'commit', '--quiet', '--message', 'Case');
    const lines = linesOf(root, { commit: 'HEAD' });
    assert.ok(lines.includes('AppRestart/linux.sh: differs from "LINUX.SH" only in upper and lower case; on Windows and macOS one would replace the other'), lines.join('\n'));
  });

  test('on disk, a file that git ignores is not checked and a new one is', () => {
    const root = committed();
    fs.writeFileSync(path.join(root, 'AppRestart/.DS_Store'), 'x');
    assert.deepEqual(linesOf(root), []);
    fs.writeFileSync(path.join(root, 'AppRestart/notes.txt'), 'x');
    const lines = linesOf(root);
    assert.equal(lines.length, 1);
    assertReports(lines, 'AppRestart/notes.txt', /is not named in Script\.json/);
    // Neither is in the commit.
    assert.deepEqual(linesOf(root, { commit: 'HEAD' }), []);
  });

  test('the command line names the commit it checked', () => {
    const root = committed();
    const result = runValidator(['--root', root, '--commit', 'HEAD']);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /Checked 2 sample scripts in commit [0-9a-f]{7}: no problems\.\n$/);
  });

  test('a revision that does not exist', () => {
    const result = runValidator(['--root', committed(), '--commit', 'no-such-branch']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^validate: cannot find the commit "no-such-branch" in .+ \(git rev-parse failed: .+\)\n$/);
    assert.equal(result.stdout, '');
  });
});

describe('the command line', () => {
  const run = runValidator;
  const broken = () =>
    repository({
      'AppRestart/windows.bat': BATCH.replace(/\r\n/g, '\n'),
      'OpenWebsite/linux.sh': null,
    });
  const LINES = [
    'AppRestart/windows.bat: line 1: 3 of 3 lines end with LF only; batch files need Windows line endings (CR LF) on every line',
    'OpenWebsite/Script.json: "Platforms.Linux" names "linux.sh", which is not in the folder',
  ];
  const withoutNotes = (output) => output.split('\n').filter((line) => !line.startsWith('skipped: ')).join('\n');

  test('one line for each problem, then a summary', () => {
    const result = run(['--root', broken()]);
    assert.equal(result.status, 1);
    assert.equal(withoutNotes(result.stdout), `${LINES.join('\n')}\n\nChecked 2 sample scripts in the files on disk: 2 problems in 2 files.\n`);
  });

  test('no problems', () => {
    const result = run(['--root', repository()]);
    assert.equal(result.status, 0);
    assert.equal(withoutNotes(result.stdout), 'Checked 2 sample scripts in the files on disk: no problems.\n');
  });

  test('on GitHub Actions each problem marks its file and line', () => {
    const summary = path.join(scratchFolder(), 'summary.md');
    const result = run(['--root', broken()], { GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary });
    assert.equal(result.status, 1);
    const lines = result.stdout.split('\n');
    assert.ok(lines.includes(`::error file=AppRestart/windows.bat,line=1::${LINES[0]}`), result.stdout);
    assert.ok(lines.includes(`::error file=OpenWebsite/Script.json::${LINES[1]}`), result.stdout);
    const written = fs.readFileSync(summary, 'utf8');
    assert.match(written, /^### Sample scripts\n\nChecked 2 sample scripts in the files on disk: 2 problems in 2 files\.\n/);
    assert.ok(written.includes(`- \`${LINES[1]}\``));
  });

  test('a missing program is a note, or a failure when the programs are required', () => {
    const nothing = scratchFolder(); // a PATH with no programs in it
    const root = repository();
    const relaxed = run(['--root', root], { PATH: nothing });
    assert.equal(relaxed.status, 0, relaxed.stdout + relaxed.stderr);
    assert.match(relaxed.stdout, /^skipped: bash is not installed, so 4 shell scripts were not checked with it$/m);
    const strict = run(['--root', root, '--require-tools'], { PATH: nothing });
    assert.equal(strict.status, 1);
    for (const program of ['bash', 'dash', 'shellcheck']) {
      assert.ok(strict.stdout.includes(`(tools): ${program} is not installed, so 4 shell scripts were not checked with it\n`), strict.stdout);
    }
  });

  test('an option it does not know', () => {
    const result = run(['--fix']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^usage: /);
  });
});
