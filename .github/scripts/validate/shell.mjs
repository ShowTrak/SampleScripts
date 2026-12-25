// Checks for shell scripts (.sh), which the Client starts with
// "/bin/sh <file>" on macOS and Linux.
//
// /bin/sh is dash on Debian, Ubuntu and Raspberry Pi OS, and bash 3.2 in sh
// mode on macOS. No Linux machine has that old bash, so the only way to vouch
// for macOS from a Linux check is to keep every .sh inside what dash accepts,
// which that bash accepts too. That is why a macOS script is held to the same
// rules as a Linux one.

import { decodeUtf8, describe, lineOf, startsWithBom } from './text.mjs';

// "set -o pipefail", written any of the usual ways, at the start of a command.
const SETS_PIPEFAIL = /(^|[;&|({]|\b(then|do|else)\b)\s*set\s[^#;&|]*\bpipefail\b/;

// The checks that need nothing but the bytes. Returns [{ line, message }].
export function checkShellFile(bytes) {
  const problems = [];
  if (startsWithBom(bytes)) {
    problems.push({ message: 'starts with a byte-order mark; /bin/sh would try to run it as a command' });
  }
  if (bytes.includes(0)) return [...problems, { message: 'is not a text file (it holds NUL bytes)' }];
  const text = decodeUtf8(bytes);
  if (text === null) return [...problems, { message: 'is not valid UTF-8 text' }];

  // A CR at the end of a line becomes part of the command: "set -eu\r" is an
  // unknown option and "fi\r" is not "fi".
  const firstCr = text.indexOf('\r');
  if (firstCr !== -1) {
    const count = text.split('\r').length - 1;
    problems.push({
      line: lineOf(text, firstCr),
      message: `has Windows line endings (CR) on ${count} ${count === 1 ? 'line' : 'lines'}; /bin/sh needs LF only`,
    });
  }

  const lines = text.split(/\r?\n/);
  // The Client runs "/bin/sh <file>" and never looks at this line, so it must
  // say what really happens. A script that says bash gets written for bash, and
  // then breaks on the machines where /bin/sh is dash.
  if (!/^#!(\/bin\/sh|\/usr\/bin\/env sh)$/.test(lines[0])) {
    problems.push({
      line: 1,
      message: `the first line must be "#!/bin/sh": the Client starts every .sh file with /bin/sh, whatever this line says (found ${describe(lines[0].slice(0, 60))})`,
    });
  }
  // dash learned "pipefail" late. The /bin/sh of Ubuntu 24.04 and older, of
  // Debian 12 and older and of Raspberry Pi OS stops at this line with "Illegal
  // option -o pipefail" and exit code 2, before the script does anything. None
  // of the programs below reports it, so it is checked here.
  lines.forEach((line, index) => {
    if (/^\s*#/.test(line) || !SETS_PIPEFAIL.test(line)) return;
    problems.push({
      line: index + 1,
      message:
        '"set -o pipefail" is not known to every /bin/sh: dash on Ubuntu 24.04 and older, Debian 12 and older and Raspberry Pi OS stops the script at this line; use "set -eu"',
    });
  });
  return problems;
}

// Asks bash, dash and shellcheck to read the files. Nothing is run.
// `files` is a list of { path }, already copied to where `programs.run` works.
export function checkShellFilesWithPrograms(files, programs) {
  if (files.length === 0) return;
  const what = `${files.length} shell ${files.length === 1 ? 'script was' : 'scripts were'}`;

  // "-n" makes a shell read a file without running it.
  for (const [program, name, pattern] of [
    ['bash', 'bash', /: line (\d+): (.*)$/],
    ['dash', 'dash (the /bin/sh of Debian and Ubuntu)', /: (\d+): (.*)$/],
  ]) {
    for (const file of files) {
      const result = programs.run(program, ['-n', file.path]);
      if (programs.missing(program, result, what)) break;
      if (result.error) {
        programs.failed(program, result);
        break;
      }
      if (result.status === 0) continue;
      const match = pattern.exec(result.stderr.split('\n')[0] ?? '');
      if (match) programs.report(file.path, Number(match[1]), `${name} cannot read it: ${match[2]}`);
      else programs.report(file.path, undefined, `${name} cannot read it: ${result.stderr.trim()}`);
    }
  }

  // shellcheck, told that the shell is dash and asked for errors only: it then
  // reports what dash cannot do at all, such as [[ ]]. dash itself only
  // complains about that when the line runs, and then carries on as if the
  // test had failed.
  const result = programs.run('shellcheck', [
    '--shell=dash',
    '--severity=error',
    '--format=json1',
    ...files.map((file) => file.path),
  ]);
  if (programs.missing('shellcheck', result, what)) return;
  let comments = null;
  try {
    comments = JSON.parse(result.stdout).comments;
  } catch {
    // reported just below
  }
  if (!Array.isArray(comments) || result.status > 1) {
    programs.failed('shellcheck', result);
    return;
  }
  for (const comment of comments) {
    programs.report(comment.file, comment.line, `shellcheck SC${comment.code}: ${comment.message}`);
  }
}
