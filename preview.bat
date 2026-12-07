@echo off
chcp 65001 >nul
rem 本機預覽網站（關閉這個視窗即停止）
cd /d "%~dp0dashboard"
where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] 找不到 Python，請安裝 Python 或加入 PATH。
  pause
  exit /b 1
)
start "" "http://localhost:8765/setup.html"
echo.
echo   跑者設定頁 : http://localhost:8765/setup.html
echo   觀看頁     : http://localhost:8765/?r=跑者編號   （設定頁「① 給朋友的觀看連結」可複製／預覽）
echo   示範模式   : http://localhost:8765/?demo=1
echo.
echo   注意：localhost 連結只有這台電腦打得開，朋友要等網站放上 GitHub Pages 後才看得到。
echo   關閉這個視窗即停止預覽。
echo.
python -m http.server 8765 --bind 127.0.0.1
pause
