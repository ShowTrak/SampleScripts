@echo off
setlocal
REM Set the full path to the application EXE
set "APP_PATH=C:\\Windows\\System32\\notepad.exe"

REM The path is in quotes wherever it is printed inside a ( ) block: a bracket
REM in it, as in "Program Files (x86)", would otherwise end the block early.
if not exist "%APP_PATH%" (
  echo Application not found: "%APP_PATH%"
  exit /b 1
)

echo Starting application: "%APP_PATH%"
REM Start-Process hands the application to Windows and comes straight back.
REM An application started with "start" keeps this script's output open, and
REM ShowTrak then waits for it until the script times out.
powershell -NoProfile -Command "Start-Process -FilePath $env:APP_PATH"
if errorlevel 1 (
  echo Failed to start "%APP_PATH%".
  exit /b 1
)

endlocal
exit /b 0
