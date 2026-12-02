!macro customCheckAppRunning
  ; O aplicativo pode estar oculto na bandeja e, por isso, não fechar com o X.
  ; Encerra somente o executável do painel antes de substituir os arquivos.
  nsExec::ExecToLog '"$SYSDIR\cmd.exe" /C taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 1000
  ; O macro CHECK_APP_RUNNING interpreta R0 == 0 como processo ainda ativo.
  StrCpy $R0 1
!macroend
