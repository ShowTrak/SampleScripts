@echo off
echo Resyncing system time...
REM Windows only runs its time service now and then, and w32tm cannot resync
REM while the service is stopped.
sc query w32time | findstr /i "RUNNING" >nul || net start w32time >nul 2>nul
w32tm /resync
REM w32tm reports a failure with a negative exit code, which "if errorlevel 1"
REM does not notice.
if %errorlevel% neq 0 (
  echo Failed to resync time (service may require elevation^).
  exit /b 1
)
echo Time resynced.
exit /b 0
