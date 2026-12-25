@echo off
setlocal
set "PROCESS_NAME=notepad.exe"
set "APP_PATH=C:\\Windows\\System32\\notepad.exe"

REM The path is in quotes wherever it is printed inside a ( ) block: a bracket
REM in it, as in "Program Files (x86)", would otherwise end the block early.
if not exist "%APP_PATH%" (
  echo Application not found: "%APP_PATH%"
  exit /b 1
)

tasklist /fi "imagename eq %PROCESS_NAME%" | find /i "%PROCESS_NAME%" >nul && (
  echo %PROCESS_NAME% already running.
  endlocal & exit /b 0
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

echo Application is running.
endlocal
exit /b 0
