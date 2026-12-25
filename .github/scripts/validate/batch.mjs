// Checks for batch files (.bat, .cmd), which the Client starts with
// "cmd.exe /c <file>". They need nothing but the bytes: no program on Linux
// can read a batch file the way cmd.exe does.

import { lineOf, startsWithBom } from './text.mjs';

// Reads a batch file command by command. Mostly it finds the places where
// cmd.exe ends a ( ) block before the author meant it to; it also finds the
// one command that cannot work in a script the Client runs (see
// timeoutCommand). cmd closes a block at the first closing bracket it meets,
// even in the middle of the text of an echo:
//
//     if errorlevel 1 (
//       echo Failed to stop the service (may require elevation).
//     )
//
// The block ends after "elevation", cmd cannot make sense of the "." that
// follows, prints ". was unexpected at this time." and abandons the whole
// script with exit code 255. It does so when it READS the block, so the script
// fails even when the condition is false and the echo would never have run.
// The cure is ^) for a bracket that is only text.
//
// This follows cmd's own rules just far enough to know where blocks open and
// close: an opening bracket counts only where a command may start (after "if
// ...", "else", "do", "&", "|" or at the start of a line), a closing bracket
// counts anywhere outside quotes, and "for ... in ( ... )" has brackets of its
// own. Variables are not expanded, so a bracket that arrives through %VAR% is
// not seen. Every rule here was compared with cmd.exe on Windows 11; the cases
// are in batch.cases.mjs.
class BlockScanner {
  problems = [];
  open = []; // the line on which each block that is still open began
  insideForList = false; // a "for ... in (" list that runs on to the next line
  line = '';
  number = 0;
  at = 0;

  scan(line, number) {
    this.line = line;
    this.number = number;
    this.at = 0;
    if (this.insideForList) {
      this.forList();
      if (this.insideForList) return;
    }
    this.command();
  }

  finish() {
    for (const start of this.open) {
      this.problems.push({
        line: start,
        message: 'the ( ) block that opens here is never closed; cmd.exe runs nothing from here on',
      });
    }
    return this.problems.sort((a, b) => a.line - b.line);
  }

  get done() {
    return this.at >= this.line.length;
  }

  get char() {
    return this.line[this.at];
  }

  isSpace(char) {
    return char === ' ' || char === '\t';
  }

  skipSpaces() {
    while (!this.done && this.isSpace(this.char)) this.at++;
  }

  skipQuoted() {
    this.at++;
    while (!this.done && this.char !== '"') this.at++;
    this.at++;
  }

  // One argument: it runs to the next space, and a quoted part may hold spaces.
  skipArgument(stops = '', stopAtEquals = false) {
    while (!this.done && !this.isSpace(this.char) && !stops.includes(this.char)) {
      if (this.char === '^') this.at += 2;
      else if (this.char === '"') this.skipQuoted();
      else if (stopAtEquals && this.line.startsWith('==', this.at)) return;
      else this.at++;
    }
  }

  // "if", "else" and the like count only as whole words.
  keyword(word) {
    if (this.line.slice(this.at, this.at + word.length).toLowerCase() !== word) return false;
    const after = this.line[this.at + word.length];
    return after === undefined || this.isSpace(after) || after === '(' || after === '/';
  }

  skipSeparators() {
    while (!this.done && (this.char === '&' || this.char === '|')) this.at++;
  }

  startsRedirection() {
    const next = this.line[this.at + 1] ?? '';
    return this.char === '>' || this.char === '<' || (/[0-9]/.test(this.char) && /[<>]/.test(next));
  }

  // "> file", ">> file", "2>&1" and the like, after the bracket that closes a block.
  skipRedirection() {
    if (/[0-9]/.test(this.char)) this.at++;
    this.at++;
    if (this.char === '>') this.at++;
    if (this.char === '&') {
      this.at++;
      while (!this.done && /[0-9]/.test(this.char)) this.at++;
    } else {
      this.skipSpaces();
      this.skipArgument(')&|');
    }
  }

  // A closing bracket where a command would start.
  closeAtCommandStart() {
    if (this.open.length > 0) {
      this.open.pop();
      return;
    }
    this.problems.push({
      line: this.number,
      message:
        'this ")" has no ( ) block left to close; a ")" in the text of an earlier command probably ended the block early (write ^) there)',
    });
  }

  // What may follow the bracket that closes a block: nothing, "else", another
  // command, a redirection or one more closing bracket. `reopen` is the line
  // the block began on when the bracket stood in the text of a command.
  afterClose(reopen) {
    for (;;) {
      this.skipSpaces();
      if (this.done) return;
      if (this.char === ')') {
        this.at++;
        this.closeAtCommandStart();
        reopen = undefined;
      } else if (this.char === '&' || this.char === '|') {
        this.skipSeparators();
        return this.command();
      } else if (this.startsRedirection()) {
        this.skipRedirection();
      } else if (this.keyword('else')) {
        this.at += 4;
        return this.command();
      } else {
        return this.unexpectedAfterClose(reopen);
      }
    }
  }

  unexpectedAfterClose(reopen) {
    const rest = this.line.slice(this.at).trim();
    const shown = rest.length > 24 ? `${rest.slice(0, 24)}...` : rest;
    if (reopen === undefined) {
      this.problems.push({
        line: this.number,
        message: `"${shown}" follows the ")" that closes a block; cmd.exe stops the script with "was unexpected at this time."`,
      });
      return;
    }
    this.problems.push({
      line: this.number,
      message: `the ")" before "${shown}" closes the ( ) block opened on line ${reopen}, and cmd.exe then stops the whole script with "was unexpected at this time."; write ^) for a bracket that is only text`,
    });
    // Carry on as if the bracket had been text, which is what was meant, so
    // that one mistake is reported once.
    this.open.push(reopen);
    this.plainCommand();
  }

  // The words of a command, up to the "&" or "|" that ends it.
  plainCommand() {
    while (!this.done) {
      const char = this.char;
      if (char === '^') {
        this.at += 2;
      } else if (char === '"') {
        this.skipQuoted();
      } else if (char === '>' || char === '<') {
        // In "2>&1" the "&" belongs to the redirection.
        this.at++;
        if (this.char === '>') this.at++;
        if (this.char === '&') this.at++;
      } else if (char === '&' || char === '|') {
        this.skipSeparators();
        return this.command();
      } else if (char === ')' && this.open.length > 0) {
        this.at++;
        return this.afterClose(this.open.pop());
      } else {
        this.at++;
      }
    }
  }

  // "if [/i] [not] <test>": the command it guards starts after the test.
  condition() {
    this.skipSpaces();
    if (this.line.slice(this.at, this.at + 2).toLowerCase() === '/i') {
      this.at += 2;
      this.skipSpaces();
    }
    if (this.keyword('not')) {
      this.at += 3;
      this.skipSpaces();
    }
    const start = this.at;
    this.skipArgument('', true);
    const first = this.line.slice(start, this.at).toLowerCase();
    this.skipSpaces();
    if (['errorlevel', 'exist', 'defined', 'cmdextversion'].includes(first)) {
      this.skipArgument();
    } else if (this.line.startsWith('==', this.at)) {
      this.at += 2;
      this.skipSpaces();
      this.skipArgument();
    } else {
      this.skipArgument(); // "a equ b" and the like
      this.skipSpaces();
      this.skipArgument();
    }
  }

  // Everything of a "for" up to the bracket that opens its list.
  forHeader() {
    while (!this.done) {
      this.skipSpaces();
      if (this.keyword('in')) {
        const back = this.at;
        this.at += 2;
        this.skipSpaces();
        if (this.char === '(') {
          this.at++;
          return this.forList();
        }
        this.at = back;
      }
      const before = this.at;
      this.skipArgument();
      if (this.at === before) this.at++;
    }
  }

  // The list of "for ... in ( list ) do": its brackets are not a block.
  forList() {
    while (!this.done) {
      if (this.char === '^') {
        this.at += 2;
      } else if (this.char === '"') {
        this.skipQuoted();
      } else if (this.char === ')') {
        this.at++;
        this.insideForList = false;
        this.skipSpaces();
        if (this.keyword('do')) this.at += 2;
        return;
      } else {
        this.at++;
      }
    }
    this.insideForList = true;
  }

  // One command, from where it starts.
  command() {
    this.skipSpaces();
    while (!this.done && this.char === '@') {
      this.at++;
      this.skipSpaces();
    }
    if (this.done) return;
    if (this.char === '(') {
      this.open.push(this.number);
      this.at++;
      return this.command();
    }
    if (this.char === ')') {
      this.at++;
      this.closeAtCommandStart();
      return this.afterClose();
    }
    if (this.char === ':') return; // a label or a "::" comment
    if (this.keyword('rem')) return; // the rest of the line is a comment
    if (this.keyword('if')) {
      this.at += 2;
      this.condition();
      return this.command();
    }
    if (this.keyword('else')) {
      this.at += 4;
      return this.command();
    }
    if (this.keyword('for')) {
      this.at += 3;
      this.forHeader();
      return this.insideForList ? undefined : this.command();
    }
    this.timeoutCommand();
    return this.plainCommand();
  }

  // "timeout /t 5" is the usual way to wait in a batch file, and it cannot work
  // here. The Client gives a script a pipe for its input, not a keyboard, and
  // timeout then prints "ERROR: Input redirection is not supported, exiting the
  // process immediately." and returns at once with error level 1, with or
  // without /nobreak. Measured on Windows 11 (build 26200) in a script started
  // the way the Client starts one: the line after "timeout /t 1" ran 10 ms
  // later, and after "ping -n 2 127.0.0.1 >nul" 1.03 s later.
  timeoutCommand() {
    if (!/^(call[ \t]+)?timeout(\.exe)?($|[ \t(/])/i.test(this.line.slice(this.at))) return;
    this.problems.push({
      line: this.number,
      message:
        '"timeout" does not wait in a script that ShowTrak runs: without a keyboard it gives up at once with an error; wait with ping instead, one ping more than the seconds ("ping -n 6 127.0.0.1 >nul" waits 5 seconds)',
    });
  }
}

// Returns [{ line, message }] for the text of a batch file: the blocks that
// end early, and each use of timeout.
export function findBatchBlockProblems(text) {
  const scanner = new BlockScanner();
  const lines = text.split(/\r\n|\n|\r/);
  for (let index = 0; index < lines.length; index++) {
    const number = index + 1;
    let line = lines[index];
    // A lone ^ at the end joins the next line to this one.
    while (/(^|[^^])(\^\^)*\^$/.test(line) && index + 1 < lines.length) {
      line = line.slice(0, -1) + lines[++index];
    }
    scanner.scan(line, number);
  }
  return scanner.finish();
}

// cmd.exe wants CR LF. With LF only it mostly copes, but "goto" and "call" can
// fail to find a label that lies across one of the 512-byte steps in which cmd
// searches the file. The script then stops with "The system cannot find the
// batch label specified". Measured on Windows 11: of 279 label positions, 12
// failed with LF only and none with CR LF.
function checkLineEndings(text) {
  const problems = [];
  const total = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  const lfOnly = text.match(/(?<!\r)\n/g)?.length ?? 0;
  if (lfOnly > 0) {
    problems.push({
      line: lineOf(text, text.search(/(?<!\r)\n/)),
      message: `${lfOnly} of ${total} lines end with LF only; batch files need Windows line endings (CR LF) on every line`,
    });
  }
  const strayCr = text.search(/\r(?!\n)/);
  if (strayCr !== -1) {
    problems.push({
      line: lineOf(text, strayCr),
      message: 'has a CR that is not followed by LF; batch files need CR LF line endings',
    });
  }
  return problems;
}

// Returns [{ line, message }] for the bytes of a batch file.
export function checkBatchFile(bytes) {
  if (startsWithBom(bytes)) {
    return [{ message: 'starts with a byte-order mark; cmd.exe would read it as part of the first command' }];
  }
  if (bytes.includes(0)) {
    return [{ message: 'is not plain text (it holds NUL bytes; cmd.exe cannot run UTF-16 batch files)' }];
  }
  const problems = [];
  const text = bytes.toString('latin1');

  // cmd.exe reads a batch file in the code page of the machine it runs on, so
  // any byte outside ASCII comes out as a different character from one machine
  // to the next. On a test machine a UTF-8 "é" in a file name became two
  // box-drawing characters.
  const odd = /[^\t\r\n\x20-\x7e]/.exec(text);
  if (odd) {
    problems.push({
      line: lineOf(text, odd.index),
      message:
        "holds a character outside plain ASCII; cmd.exe reads the file in each machine's own code page, so it would differ from machine to machine",
    });
  }
  return [...problems, ...checkLineEndings(text), ...findBatchBlockProblems(text)];
}
