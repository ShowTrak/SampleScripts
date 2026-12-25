// Checks the sample scripts in this repository before they reach anyone.
//
// Every ShowTrak Server downloads this repository from the main branch on
// GitHub (when it starts, and again when the sample list is opened and six
// hours have passed) and offers the scripts to its users, who run them on show
// machines. Nothing else stands between a push and those machines. So this
// fails on anything that would stop a Server from listing a script, or stop a
// script from running the way it reads.
//
// How a Server reads the repository. This is the same in every release since
// 3.3.0, the first one with sample scripts:
//   - it asks GitHub for the list of every file on main;
//   - it ignores files at the top level;
//   - a top-level folder is a sample script when a file called exactly
//     "Script.json" sits directly inside it. The Server then downloads every
//     file in that folder, at any depth, and copies them all into each script a
//     user makes from the sample;
//   - a folder without that file is ignored. That is why this validator and its
//     workflow can live under .github, and why a Script.json must never appear
//     directly inside .github or any other folder that is not a script;
//   - a Script.json that is not valid JSON makes its script vanish from the
//     list without a word to the user. Any other fault in it is quietly
//     replaced by a default.
//
// How a script is started. This is the same in every Client since 3.3.0, and on
// the Server for scripts it runs on its own machine:
//   - Windows: .bat and .cmd by "cmd.exe /c <file>", .ps1 by Windows PowerShell
//     5.1 ("powershell.exe -File <file>");
//   - macOS and Linux: .sh by "/bin/sh <file>". The first line of the file does
//     NOT choose the shell.
//
// The rules for each kind of file are in the validate folder next to this
// file, each with the reason for it: script-json.mjs, shell.mjs, batch.mjs and
// powershell.mjs. This file checks what belongs where and ties them together.
//
// Usage:
//   node .github/scripts/validate.mjs                 check the files on disk
//   node .github/scripts/validate.mjs --commit HEAD   check a commit, byte for byte
//   --root <dir>      the repository to check (default: the one this file is in)
//   --require-tools   fail when bash, dash, shellcheck or pwsh is needed but missing
//
// The workflow uses --commit: git can change line endings when it writes files
// to disk, so only the committed bytes are what GitHub hands to a Server.
//
// It needs Node and nothing else. bash, dash, shellcheck and pwsh are used
// when they are installed; without --require-tools a missing one is skipped
// with a note.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { checkBatchFile } from './validate/batch.mjs';
import { checkPowerShellFile, checkPowerShellFilesWithPrograms } from './validate/powershell.mjs';
import { CONFIG_NAME, FILE_NAME, kindOf, parseScriptConfig, PLATFORMS } from './validate/script-json.mjs';
import { checkShellFile, checkShellFilesWithPrograms } from './validate/shell.mjs';
import { describe, isObject } from './validate/text.mjs';
import { readCommit, readDisk } from './validate/tree.mjs';

const BYTE_CHECKS = { batch: checkBatchFile, powershell: checkPowerShellFile, shell: checkShellFile };

// A Server keeps every file of every sample in one cache file and sends each
// script to its clients, so a large file costs every install. Real scripts are
// about a kilobyte.
const MAX_FILE_BYTES = 256 * 1024;
// GitHub cuts its file list off at 100,000 entries or 7 MB (about 30,000
// entries here) and Servers do not notice, so scripts past the cut would
// vanish. Stay far below it.
const MAX_TREE_ENTRIES = 5000;

// The folder name is what Servers use as the id of a sample.
const FOLDER_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// Names Windows keeps for devices, whatever extension follows.
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

// The top-level folders, in order, each with the entries inside it. Files at
// the top level belong to no folder: every Server ignores them.
function topLevelFolders(entries, report) {
  const folders = new Map();
  for (const entry of entries) {
    const slash = entry.path.indexOf('/');
    if (slash === -1) {
      // A submodule looks like a folder but holds nothing a Server can download.
      if (entry.kind === 'submodule') report(entry.path, undefined, 'is a git submodule; Servers cannot read it');
      continue;
    }
    const folder = entry.path.slice(0, slash);
    if (!folders.has(folder)) folders.set(folder, []);
    folders.get(folder).push({ ...entry, name: entry.path.slice(slash + 1) });
  }
  return [...folders].sort(([a], [b]) => (a < b ? -1 : 1));
}

// The files that sit directly in a script folder, by name. Every one of them
// is downloaded by every Server and copied into each script made from the
// sample, so whatever cannot be a script file is reported and left out.
// `spelling` maps each name in lower case to the name as written.
function plainFiles(entries, report) {
  const files = new Map();
  const spelling = new Map();
  for (const entry of entries) {
    if (entry.name.includes('/')) {
      report(entry.path, undefined, 'is in a sub-folder; the files of a script sit directly in its folder');
      continue;
    }
    if (entry.kind !== 'file') {
      const what = entry.kind === 'symlink' ? 'symbolic link' : 'git submodule';
      report(entry.path, undefined, `is a ${what}; Servers would not get the file it points to`);
      continue;
    }
    if (!FILE_NAME.test(entry.name) || WINDOWS_DEVICE_NAME.test(entry.name) || entry.name.endsWith('.')) {
      report(
        entry.path,
        undefined,
        'is not a name a script file may have (letters, digits, dot, dash and underscore, starting with a letter or digit); every Server would download it as part of this script'
      );
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (spelling.has(lower)) {
      report(
        entry.path,
        undefined,
        `differs from "${spelling.get(lower)}" only in upper and lower case; on Windows and macOS one would replace the other`
      );
      continue;
    }
    spelling.set(lower, entry.name);
    if (entry.size > MAX_FILE_BYTES) {
      report(
        entry.path,
        undefined,
        `is ${entry.size} bytes; every Server downloads and keeps every file (limit ${MAX_FILE_BYTES})`
      );
    } else if (entry.size === 0) {
      report(entry.path, undefined, 'is empty');
    } else {
      files.set(entry.name, entry);
    }
  }
  return { files, spelling };
}

// The parsed Script.json of a folder, or undefined when there is none to read.
function readConfig(folder, entries, files, report) {
  if (!entries.some((entry) => entry.name === CONFIG_NAME)) {
    const misspelt = entries.find((entry) => entry.name.toLowerCase() === CONFIG_NAME.toLowerCase());
    if (misspelt) {
      report(
        misspelt.path,
        undefined,
        `must be spelt exactly "${CONFIG_NAME}"; Servers do not see any other spelling, so they do not list this script`
      );
    } else {
      report(`${folder}/${CONFIG_NAME}`, undefined, 'is missing; without it no Server lists this script');
    }
    return undefined;
  }
  if (!files.has(CONFIG_NAME)) return undefined; // reported already: a link, too large or empty
  const { config, problems } = parseScriptConfig(files.get(CONFIG_NAME).read());
  for (const message of problems) report(`${folder}/${CONFIG_NAME}`, undefined, message);
  return config;
}

// The files that "Platforms" names, each with the kind it is checked as
// (undefined for a kind that may not be used; Script.json has said so).
function namedFiles(folder, platforms, entries, { files, spelling }, report) {
  const named = new Map();
  for (const platform of PLATFORMS) {
    const name = platforms[platform];
    if (typeof name !== 'string' || name === '' || !FILE_NAME.test(name)) continue;
    const written = spelling.get(name.toLowerCase());
    if (files.has(name)) {
      named.set(name, kindOf(platform, name) ?? named.get(name));
    } else if (written !== undefined && written !== name) {
      report(
        `${folder}/${CONFIG_NAME}`,
        undefined,
        `"Platforms.${platform}" says ${describe(name)} but the file is called "${written}"; upper and lower case must match`
      );
      named.set(written, named.get(written)); // the file is spoken for: one mistake, one report
    } else if (!entries.some((entry) => entry.name === name)) {
      report(
        `${folder}/${CONFIG_NAME}`,
        undefined,
        `"Platforms.${platform}" names ${describe(name)}, which is not in the folder`
      );
    }
  }
  return named;
}

// One script folder. Returns its name and the script files to hand to the
// outside programs: { name, files: [{ path, kind, bytes }] }. A file that is
// not even plain text has been reported and is left out.
function checkScriptFolder(folder, entries, report) {
  if (!FOLDER_NAME.test(folder)) {
    report(folder, undefined, 'a script folder name may only use letters, digits, dash and underscore (64 at most)');
  }
  const found = plainFiles(entries, report);
  const config = readConfig(folder, entries, found.files, report);
  if (!isObject(config)) return { name: '', files: [] };
  const name = typeof config.Name === 'string' ? config.Name : '';
  if (!isObject(config.Platforms)) return { name, files: [] };

  const named = namedFiles(folder, config.Platforms, entries, found, report);
  for (const fileName of found.files.keys()) {
    if (fileName === CONFIG_NAME || named.has(fileName)) continue;
    report(
      `${folder}/${fileName}`,
      undefined,
      `is not named in ${CONFIG_NAME}, yet every Server would download it and copy it into each script made from this sample; remove it or name it under "Platforms"`
    );
  }
  const files = [];
  for (const [fileName, kind] of named) {
    if (!kind) continue;
    const bytes = found.files.get(fileName).read();
    const problems = BYTE_CHECKS[kind](bytes);
    for (const problem of problems) report(`${folder}/${fileName}`, problem.line, problem.message);
    if (!problems.some((problem) => problem.unreadable)) files.push({ path: `${folder}/${fileName}`, kind, bytes });
  }
  return { name, files };
}

// Users pick a sample by its name, and its folder is its id.
function checkNamesAreUnique(scripts, report) {
  const folders = new Map();
  const names = new Map();
  for (const { folder, name } of scripts) {
    const lowerFolder = folder.toLowerCase();
    if (folders.has(lowerFolder)) {
      report(
        folder,
        undefined,
        `differs from the folder "${folders.get(lowerFolder)}" only in upper and lower case; on Windows and macOS one would replace the other`
      );
    } else folders.set(lowerFolder, folder);
    const lowerName = name.trim().toLowerCase();
    if (!lowerName) continue;
    if (names.has(lowerName)) {
      report(
        `${folder}/${CONFIG_NAME}`,
        undefined,
        `"Name" ${describe(name)} is already used by ${names.get(lowerName)}/${CONFIG_NAME}; users could not tell the two apart`
      );
    } else names.set(lowerName, folder);
  }
}

// Runs the checks that need another program (bash, dash, shellcheck, pwsh).
// Each program reads copies in a scratch folder, so the same code checks a
// commit and the files on disk. No script is ever run.
function checkWithPrograms(files, requireTools, report, note) {
  const shell = files.filter((file) => file.kind === 'shell');
  const powershell = files.filter((file) => file.kind === 'powershell');
  if (shell.length + powershell.length === 0) return;

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sample-scripts-'));
  const programs = {
    report,
    run: (program, args, env) =>
      spawnSync(program, args, {
        cwd: scratch,
        encoding: 'utf8',
        timeout: 120000,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, ...env },
      }),
    // True when the program is not installed. That fails the check only when
    // the caller said the programs are required, as the workflow does.
    missing: (program, result, what) => {
      if (result.error?.code !== 'ENOENT') return false;
      const said = `${program} is not installed, so ${what} not checked with it`;
      if (requireTools) report('(tools)', undefined, said);
      else note(`skipped: ${said}`);
      return true;
    },
    failed: (program, result) => {
      const why = result.error?.message ?? (result.stderr || `exit code ${result.status}`).trim();
      report('(tools)', undefined, `${program} did not run: ${why}`);
    },
  };
  try {
    for (const file of [...shell, ...powershell]) {
      fs.mkdirSync(path.join(scratch, path.dirname(file.path)), { recursive: true });
      fs.writeFileSync(path.join(scratch, file.path), file.bytes);
    }
    checkShellFilesWithPrograms(shell, programs);
    checkPowerShellFilesWithPrograms(powershell, programs);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// Checks a repository. Returns { problems, notes, scripts, label }; each
// problem is { file, line, message } with `file` counted from the top of the
// repository, and `scripts` is the number of script folders.
export function validate({ root, commit, requireTools = false }) {
  const tree = commit ? readCommit(root, commit) : readDisk(root);
  const problems = [];
  const notes = [];
  const report = (file, line, message) => problems.push({ file, line, message });

  if (tree.count > MAX_TREE_ENTRIES) {
    report(
      '(repository)',
      undefined,
      `holds ${tree.count} files and folders; GitHub cuts its file list short for large repositories and Servers would lose scripts without noticing (keep it under ${MAX_TREE_ENTRIES})`
    );
  }

  const scripts = [];
  const scriptFiles = [];
  for (const [folder, entries] of topLevelFolders(tree.entries, report)) {
    if (folder.startsWith('.')) {
      // Not a script. But every Server would list it as one, and download all
      // of it, the moment a Script.json sits directly inside.
      if (entries.some((entry) => entry.name === CONFIG_NAME)) {
        report(
          `${folder}/${CONFIG_NAME}`,
          undefined,
          `makes every Server list "${folder}" as a sample script and download every file in it; only script folders may hold a ${CONFIG_NAME}`
        );
      }
      continue;
    }
    const script = checkScriptFolder(folder, entries, report);
    scripts.push({ folder, name: script.name });
    scriptFiles.push(...script.files);
  }
  checkNamesAreUnique(scripts, report);
  checkWithPrograms(scriptFiles, requireTools, report, (text) => notes.push(text));

  problems.sort(
    (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || (a.line ?? 0) - (b.line ?? 0)
  );
  return { problems, notes, scripts: scripts.length, label: tree.label };
}

// One line per problem: "<folder>/<file>: what is wrong".
export function formatProblem({ file, line, message }) {
  return line === undefined ? `${file}: ${message}` : `${file}: line ${line}: ${message}`;
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

const USAGE = 'usage: node validate.mjs [--root <dir>] [--commit <revision>] [--require-tools]';

function readArguments(argv) {
  const options = {
    root: fileURLToPath(new URL('../../', import.meta.url)),
    commit: undefined,
    requireTools: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '--require-tools') options.requireTools = true;
    else if (argument === '--root' && argv[index + 1]) options.root = argv[++index];
    else if (argument === '--commit' && argv[index + 1]) options.commit = argv[++index];
    else return null;
  }
  options.root = path.resolve(options.root);
  return options;
}

// Prints the problems. On GitHub Actions each one is written as an error
// command instead, which shows it in the log and marks the file it is about.
function printProblems(problems) {
  const onGitHub = process.env.GITHUB_ACTIONS === 'true';
  const data = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const property = (text) => data(text).replace(/:/g, '%3A').replace(/,/g, '%2C');
  for (const problem of problems) {
    const text = formatProblem(problem);
    if (!onGitHub) console.log(text);
    else if (problem.file.startsWith('(')) console.log(`::error::${data(text)}`);
    else {
      const line = problem.line === undefined ? '' : `,line=${problem.line}`;
      console.log(`::error file=${property(problem.file)}${line}::${data(text)}`);
    }
  }
}

function main(argv) {
  const options = readArguments(argv);
  if (!options) {
    console.error(USAGE);
    return 2;
  }
  let result;
  try {
    result = validate(options);
  } catch (error) {
    console.error(`validate: ${error.message}`);
    return 2;
  }
  printProblems(result.problems);
  for (const note of result.notes) console.log(note);

  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const count = result.problems.length;
  const files = new Set(result.problems.map((problem) => problem.file)).size;
  const checked = `Checked ${plural(result.scripts, 'sample script')} in ${result.label}`;
  const summary =
    count === 0
      ? `${checked}: no problems.`
      : `${checked}: ${plural(count, 'problem')} in ${plural(files, 'file')}.`;
  console.log(count === 0 ? summary : `\n${summary}`);

  // The same list on the summary page of the workflow run.
  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = ['### Sample scripts', '', summary, ''];
    for (const problem of result.problems) lines.push(`- \`${formatProblem(problem).replace(/`/g, "'")}\``);
    try {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
    } catch {
      // The summary page is a convenience; the log has everything.
    }
  }
  return count === 0 ? 0 : 1;
}

// Run only when started as a program, not when a test imports this file.
function startedDirectly() {
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}
if (startedDirectly()) process.exitCode = main(process.argv.slice(2));
