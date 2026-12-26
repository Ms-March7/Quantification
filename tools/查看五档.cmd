@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0.."
set PYTHONUTF8=1
where py >nul 2>&1
if errorlevel 1 (
    python -B -m research.quotes --samples 12 --interval 5 --view
) else (
    py -3 -B -m research.quotes --samples 12 --interval 5 --view
)
pause
endlocal
