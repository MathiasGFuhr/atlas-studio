; ============================================================================
; Atlas Studio — NSIS Premium Dark Installer (Identidade Luz ambiente · PT-BR)
; 100% compatível com electron-builder + electron-updater
; ============================================================================

; Cores oficiais Luz ambiente (DESIGN.md):
;   bg / header / sidebar: #0F0D0D
;   ivory text:            #FFFAF7
;   muted text:            #BDB2AD
;   accent coral:          #FF5A36

!define MUI_BGCOLOR "0F0D0D"
!define MUI_TEXTCOLOR "FFFAF7"
!define MUI_HEADER_TRANSPARENT_TEXT
!define MUI_WELCOMEFINISHPAGE_BITMAP_NOSTRETCH
!define MUI_UNWELCOMEFINISHPAGE_BITMAP_NOSTRETCH
!define MUI_HEADERIMAGE_BITMAP_NOSTRETCH
!define MUI_HEADERIMAGE_UNBITMAP_NOSTRETCH

!define MUI_DIRECTORYPAGE_TEXT_TOP "Escolha a pasta onde o Atlas Studio será instalado. Para manter o local padrão recomendado, clique em Instalar."
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "Instalação concluída"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "O Atlas Studio foi configurado com sucesso."

!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT atlasGuiInit
!else
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.atlasGuiInit
!endif

!macro customHeader
  BrandingText "Atlas Studio ${VERSION} · Direção Audiovisual Musical"
!macroend

; O instalador fecha o Atlas sozinho. A verificação padrão do electron-builder não enxerga
; um processo único restante (o FlowPilot) e parava em "Não é possível fechar o Atlas Studio".
!macro customCheckAppRunning
  Push $0
  Push $1
  InitPluginsDir
  File "/oname=$PLUGINSDIR\close-running-app.ps1" "${BUILD_RESOURCES_DIR}\close-running-app.ps1"
  System::Call 'kernel32::GetCurrentProcessId() i .r1'
  System::Call 'kernel32::SetEnvironmentVariable(t "ATLAS_CLOSE_DIR", t "$INSTDIR")'
  System::Call 'kernel32::SetEnvironmentVariable(t "ATLAS_CLOSE_SCRIPT", t "$PLUGINSDIR\close-running-app.ps1")'
  DetailPrint "$(appClosing)"
  nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -Command "& ([scriptblock]::Create([IO.File]::ReadAllText($$env:ATLAS_CLOSE_SCRIPT))) -InstallDir $$env:ATLAS_CLOSE_DIR -InstallerPid $1"`
  Pop $0
  ${if} $0 != 0
    ; PowerShell bloqueado ou processo resistente: última tentativa pelo nome do executável.
    nsExec::Exec `"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"`
    Pop $0
    Sleep 1500
  ${endIf}
  Pop $1
  Pop $0
!macroend

!macro atlasApplyWindowDarkTheme
  ; Barra de título Dark Mode nativa no Windows 10/11 (DWMWA_USE_IMMERSIVE_DARK_MODE = 20, fallback 19)
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 19, *i 1, i 4)'

  ; Banner superior das páginas internas (Install Mode / Pasta / Progresso) em #0F0D0D
  ; mesclando perfeitamente com build/installerHeader.bmp (150x57) à direita
  GetDlgItem $0 $HWNDPARENT 1034
  SetCtlColors $0 0xFFFAF7 0x0F0D0D
  GetDlgItem $0 $HWNDPARENT 1037
  SetCtlColors $0 0xFFFAF7 transparent
  GetDlgItem $0 $HWNDPARENT 1038
  SetCtlColors $0 0xBDB2AD transparent
!macroend

!ifndef BUILD_UNINSTALLER
  Function atlasGuiInit
    !insertmacro atlasApplyWindowDarkTheme
  FunctionEnd

  !macro customWelcomePage
    !insertmacro skipPageIfUpdated
    !define MUI_WELCOMEPAGE_TITLE "Bem-vindo ao Atlas Studio"
    !define MUI_WELCOMEPAGE_TITLE_3LINES
    !define MUI_WELCOMEPAGE_TEXT "Direção audiovisual musical de ponta a ponta — da análise da música e Bíblia Visual ao storyboard, LipSync, Google Flow e edição cinematográfica.$\r$\n$\r$\nEste assistente instalará o Atlas Studio ${VERSION} no seu computador.$\r$\n$\r$\nClique em Avançar para continuar."
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW atlasWelcomeShow
    !insertmacro MUI_PAGE_WELCOME

    Function atlasWelcomeShow
      SetCtlColors $mui.WelcomePage 0xFFFAF7 0x0F0D0D
      SetCtlColors $mui.WelcomePage.Title 0xFFFAF7 0x0F0D0D
      SetCtlColors $mui.WelcomePage.Text 0xBDB2AD 0x0F0D0D
    FunctionEnd
  !macroend

  !macro customFinishPage
    !ifndef HIDE_RUN_AFTER_FINISH
      Function StartApp
        ${if} ${isUpdated}
          StrCpy $1 "--updated"
        ${else}
          StrCpy $1 ""
        ${endif}
        ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
      FunctionEnd

      !define MUI_FINISHPAGE_RUN
      !define MUI_FINISHPAGE_RUN_TEXT "Abrir o Atlas Studio agora"
      !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
    !endif
    !define MUI_FINISHPAGE_TITLE "Atlas Studio instalado"
    !define MUI_FINISHPAGE_TITLE_3LINES
    !define MUI_FINISHPAGE_TEXT "Tudo pronto para a estreia.$\r$\n$\r$\nO Atlas Studio ${VERSION} foi instalado com sucesso e seus projetos e bancos de dados locais continuam preservados.$\r$\n$\r$\nClique em Concluir para fechar o assistente."
    !define MUI_PAGE_CUSTOMFUNCTION_SHOW atlasFinishShow
    !insertmacro MUI_PAGE_FINISH

    Function atlasFinishShow
      SetCtlColors $mui.FinishPage 0xFFFAF7 0x0F0D0D
      SetCtlColors $mui.FinishPage.Title 0xFFFAF7 0x0F0D0D
      SetCtlColors $mui.FinishPage.Text 0xBDB2AD 0x0F0D0D
      !ifndef HIDE_RUN_AFTER_FINISH
        ; Remove tema visual clássico do checkbox Win32 para garantir texto marfim legível sobre #0F0D0D
        System::Call 'uxtheme::SetWindowTheme(p $mui.FinishPage.Run, w "", w "")'
        SetCtlColors $mui.FinishPage.Run 0xFFFAF7 0x0F0D0D
      !endif
    FunctionEnd
  !macroend
!else
  Function un.atlasGuiInit
    !insertmacro atlasApplyWindowDarkTheme
  FunctionEnd
!endif
