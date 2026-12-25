@echo off
setlocal
REM Configure both the process name and full path
set "PROCESS_NAME=notepad.exe"
set "APP_PATH=C:\\Windows\\System32\\notepad.exe"

REM The path is in quotes wherever it is printed inside a ( ) block: a bracket
REM in it, as in "Program Files (x86)", would otherwise end the block early.
if not exist "%APP_PATH%" (
  echo Application not found: "%APP_PATH%"
  exit /b 1
)

echo Restarting application: %PROCESS_NAME%
rem Try to stop if running
 tasklist /fi "imagename eq %PROCESS_NAME%" | find /i "%PROCESS_NAME%" >nul && taskkill /f /im "%PROCESS_NAME%" >nul 2>nul
REM Wait a second for it to close. Not with "timeout": that needs a keyboard,
REM which a script run by ShowTrak does not have, and gives up without waiting.
ping -n 2 127.0.0.1 >nul

REM Start-Process hands the application to Windows and comes straight back.
REM An application started with "start" keeps this script's output open, and
REM ShowTrak then waits for it until the script times out.
powershell -NoProfile -Command "Start-Process -FilePath $env:APP_PATH"
if errorlevel 1 (
  echo Failed to start "%APP_PATH%".
  exit /b 1
)

echo Application restarted.
endlocal
exit /b 0
