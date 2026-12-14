@echo off
chcp 65001 >nul
setlocal EnableExtensions

echo ====================================================
echo  边镇安居 · 清空本地数据工具（房屋、人员、标签、地图）
echo ====================================================
echo.
echo 本操作将清空本机数据中的：
echo   1. 全部房屋与人员档案
echo   2. 全部人员/房屋标签
echo   3. 全部地图分区、离线瓦片及内置默认底图
echo.
echo 本操作会保留：软件授权信息、锁屏密码及基础系统名称配置。
echo 执行成功后，本脚本将自动重命名为「%~nx0.lock」防止误操作；
echo 如需再次使用，手动去掉文件名末尾的「.lock」后缀即可恢复运行。
echo.

:: 检查英文进程 baxz.exe 是否仍在运行，避免关闭客户端时回写旧数据
tasklist /FI "IMAGENAME eq baxz.exe" 2>nul | find /I "baxz.exe" >nul
if %errorlevel%==0 (
  echo [提示] 检测到客户端进程 baxz.exe 正在运行，请先完全退出客户端后再运行本脚本！
  echo.
  pause
  exit /b 1
)

set /p "CONFIRM=确认执行清空操作吗？请输入 YES 后回车继续："
if /I not "%CONFIRM%"=="YES" (
  echo.
  echo 已取消操作，本地数据未改动，脚本未锁定。
  pause
  exit /b 0
)

echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "function u([string]$b){ [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b)) };" ^
  "$appName = u '6L656ZWH5a6J5bGF';" ^
  "$defaultSub = u '5bGF5rCR5LiO5oi/5bGL5a6e5pmv5L+h5oGv566h55CG57O757uf';" ^
  "$defaultTown = u '5biV6YeM6ZWH';" ^
  "$appData = $env:APPDATA;" ^
  "$primaryDir = Join-Path $appData 'baxz\data';" ^
  "$targets = @($primaryDir);" ^
  "$devDir = Join-Path $appData 'baxz-desktop\data';" ^
  "if (Test-Path $devDir) { $targets += $devDir };" ^
  "$emptyMapUrl = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNjAwIiBoZWlnaHQ9IjEwMDAiIHZpZXdCb3g9IjAgMCAxNjAwIDEwMDAiPjxkZWZzPjxwYXR0ZXJuIGlkPSJncmlkIiB3aWR0aD0iNjQiIGhlaWdodD0iNjQiIHBhdHRlcm5Vbml0cz0idXNlclNwYWNlT25Vc2UiPjxwYXRoIGQ9Ik0gNjQgMCBMIDAgMCAwIDY0IiBmaWxsPSJub25lIiBzdHJva2U9IiNFMkU4RjAiIHN0cm9rZS13aWR0aD0iMSIvPjwvcGF0dGVybj48L2RlZnM+PHJlY3Qgd2lkdGg9IjE2MDAiIGhlaWdodD0iMTAwMCIgZmlsbD0iI0Y4RkFGQyIvPjxyZWN0IHdpZHRoPSIxNjAwIiBoZWlnaHQ9IjEwMDAiIGZpbGw9InVybCgjZ3JpZCkiLz48dGV4dCB4PSI4MDAiIHk9IjQ4NiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZmlsbD0iIzk0QTNCOCIgZm9udC1mYW1pbHk9InNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMjgiIGZvbnQtd2VpZ2h0PSI2MDAiPuaaguaXoOWunuaZr+W6leWbvjwvdGV4dD48dGV4dCB4PSI4MDAiIHk9IjUyOCIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZmlsbD0iI0NCRDVFMSIgZm9udC1mYW1pbHk9InNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTgiPuivt+WcqOWPs+S4iuinkuOAjOezu+e7n+mFjee9ruOAjeS4reS4iuS8oOaWsOeahOWunuaZr+W6leWbvjwvdGV4dD48L3N2Zz4=';" ^
  "$utf8NoBom = New-Object System.Text.UTF8Encoding($false);" ^
  "foreach ($dir in $targets) {" ^
  "  New-Item -ItemType Directory -Path $dir -Force | Out-Null;" ^
  "  $statePath = Join-Path $dir 'app_state.json';" ^
  "  $tilesDir = Join-Path $dir 'map_tiles';" ^
  "  $prev = $null;" ^
  "  if (Test-Path $statePath) { try { $prev = Get-Content -Path $statePath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $prev = $null } };" ^
  "  if (Test-Path $tilesDir) { Remove-Item -Path $tilesDir -Recurse -Force };" ^
  "  $state = [ordered]@{" ^
  "    systemName = if ($prev -and $prev.systemName) { [string]$prev.systemName } else { $appName };" ^
  "    systemSubtitle = if ($prev -and $null -ne $prev.systemSubtitle) { [string]$prev.systemSubtitle } else { $defaultSub };" ^
  "    townName = if ($prev -and $prev.townName) { [string]$prev.townName } else { $defaultTown };" ^
  "    defaultMapScale = $null;" ^
  "    lastBackupTime = '';" ^
  "    customLogoDataUrl = if ($prev -and $prev.customLogoDataUrl) { $prev.customLogoDataUrl } else { $null };" ^
  "    customMapDataUrl = $emptyMapUrl;" ^
  "    customMapMeta = $null;" ^
  "    tags = @();" ^
  "    households = @();" ^
  "    mapZones = @()" ^
  "  };" ^
  "  $json = $state | ConvertTo-Json -Depth 10;" ^
  "  $tmpPath = $statePath + '.' + $PID + '.tmp';" ^
  "  [IO.File]::WriteAllText($tmpPath, $json, $utf8NoBom);" ^
  "  Move-Item -Path $tmpPath -Destination $statePath -Force;" ^
  "  Write-Host ('[OK] ' + $dir);" ^
  "}"

if errorlevel 1 (
  echo.
  echo [失败] 清空过程中出现错误，脚本未锁定，请检查上方报错信息。
  pause
  exit /b 1
)

echo.
echo [防误操作已生效] 正在将本脚本锁定为：%~nx0.lock
echo 提示：如需再次使用，手动去掉文件名末尾的「.lock」后缀即可。
echo 全部清空完成，重新启动「边镇安居」即可看到干净的空数据环境。
echo.
pause
if exist "%~f0.lock" del /f /q "%~f0.lock" >nul 2>nul
ren "%~f0" "%~nx0.lock" & exit /b 0
