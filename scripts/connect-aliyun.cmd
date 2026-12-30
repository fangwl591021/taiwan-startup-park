@echo off
setlocal
cd /d "%~dp0.."
powershell.exe -NoProfile -File "%~dp0connect-aliyun.ps1" -BindProduction
if errorlevel 1 (
  echo Stopped. Do not retry if a model check was attempted. Return to the conversation.
) else (
  echo Validation passed. The API key is stored on the Worker. Return to the conversation to finish the code release.
)
pause
endlocal
