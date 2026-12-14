!macro customHeader
  !ifdef BUILD_UNINSTALLER
    ; macOS 下 electron-builder 通过 UninstallerReader 静态提取卸载程序，未写入末尾 CRC32；
    ; 关闭卸载程序的 CRC 校验，避免 Windows 运行 Uninstall 时报 "Installer integrity check has failed"
    CRCCheck off
  !endif
!macroend

!macro preInit
  ; 默认安装路径使用纯英文目录 BAXZ，避免中文安装路径导致兼容问题（桌面/开始菜单快捷方式仍保持中文“边镇安居”）
  SetRegView 64
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES64\BAXZ"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\BAXZ"
  SetRegView 32
  WriteRegExpandStr HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation "$PROGRAMFILES\BAXZ"
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\BAXZ"
!macroend

!macro customCheckAppRunning
  ; 直接调用 taskkill.exe 结束英文进程名 baxz.exe 的完整进程树
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $R0
  ; 等待 Windows 彻底释放 .asar 与可执行文件句柄，避免覆盖安装或卸载旧版时 CopyFiles 报错
  Sleep 800
!macroend
