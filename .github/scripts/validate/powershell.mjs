// Checks for PowerShell scripts (.ps1), which the Client starts with Windows
// PowerShell 5.1: "powershell.exe -NoProfile -ExecutionPolicy Bypass -File".
// That is the PowerShell every Windows has. PowerShell 7 is a separate install
// that show machines may not have, and it accepts syntax that 5.1 does not.

import { decodeUtf8, startsWithBom } from './text.mjs';

// The checks that need nothing but the bytes. Returns [{ line, message }]. A
// problem marked `unreadable` is reported once: the file is not handed to pwsh.
export function checkPowerShellFile(bytes) {
  if (bytes.includes(0)) {
    return [{ unreadable: true, message: 'is not UTF-8 text (it holds NUL bytes); save it as UTF-8' }];
  }
  if (decodeUtf8(bytes) === null) return [{ unreadable: true, message: 'is not valid UTF-8 text' }];
  // Windows PowerShell 5.1 reads a file without a byte-order mark in the
  // machine's own code page, so "é" saved as UTF-8 prints as "Ã©".
  if (!startsWithBom(bytes) && bytes.some((byte) => byte > 0x7e)) {
    return [
      {
        message:
          'holds characters outside plain ASCII but no UTF-8 byte-order mark; Windows PowerShell 5.1 would misread them (save as "UTF-8 with BOM")',
      },
    ];
  }
  return [];
}

// Run by PowerShell 7 (pwsh), which exists on Linux. It parses each file
// without running it and lists what Windows PowerShell 5.1 cannot read: the
// syntax errors, and the syntax that only exists since PowerShell 7. Each item
// of that second list was confirmed against the real 5.1 parser.
const PARSER = `
$ErrorActionPreference = 'Stop'
$found = [System.Collections.Generic.List[object]]::new()
$newTokens = @{ QuestionQuestion = '??'; QuestionQuestionEquals = '??='; QuestionDot = '?.'; QuestionLBracket = '?[' }
foreach ($file in @($env:SAMPLE_SCRIPTS_PS1 | ConvertFrom-Json)) {
  $tokens = $null
  $errors = $null
  $full = (Resolve-Path -LiteralPath $file).ProviderPath
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($full, [ref]$tokens, [ref]$errors)
  foreach ($e in $errors) {
    $found.Add(@{ file = $file; line = $e.Extent.StartLineNumber; message = $e.Message })
  }
  foreach ($node in $ast.FindAll({ $true }, $true)) {
    $what = switch ($node.GetType().Name) {
      'TernaryExpressionAst' { 'the "a ? b : c" operator' }
      'PipelineChainAst' { 'the "&&" and "||" operators' }
      'PipelineAst' { if ($node.Background) { 'a "&" at the end of a command' } }
      'NamedBlockAst' { if ([string]$node.BlockKind -eq 'Clean') { 'a "clean" block' } }
    }
    if ($what) {
      $found.Add(@{ file = $file; line = $node.Extent.StartLineNumber; message = "$what (PowerShell 7 only)" })
    }
  }
  foreach ($token in $tokens) {
    $kind = [string]$token.Kind
    if ($newTokens.ContainsKey($kind)) {
      $found.Add(@{ file = $file; line = $token.Extent.StartLineNumber; message = ('the "' + $newTokens[$kind] + '" operator (PowerShell 7 only)') })
    }
  }
}
ConvertTo-Json -InputObject @($found) -Compress -Depth 3
`;

// Asks pwsh to parse the files. Nothing is run.
// `files` is a list of { path }, already copied to where `programs.run` works.
export function checkPowerShellFilesWithPrograms(files, programs) {
  if (files.length === 0) return;
  const what = `${files.length} PowerShell ${files.length === 1 ? 'script was' : 'scripts were'}`;
  const result = programs.run(
    'pwsh',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', PARSER],
    { SAMPLE_SCRIPTS_PS1: JSON.stringify(files.map((file) => file.path)) }
  );
  if (programs.missing('pwsh', result, what)) return;
  let found = null;
  try {
    found = JSON.parse(result.stdout);
  } catch {
    // reported just below
  }
  if (!Array.isArray(found) || result.status !== 0) {
    programs.failed('pwsh', result);
    return;
  }
  for (const item of found) {
    programs.report(item.file, item.line, `Windows PowerShell 5.1 cannot read it: ${item.message}`);
  }
}
