// The measurements behind the ( ) block rules in batch.mjs, kept as the test
// cases for them (validate.test.mjs runs every one).
//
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
export const BATCH_CASES = [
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
