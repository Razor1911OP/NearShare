!macro customInstall
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="NearShare desktop on private networks" program="$INSTDIR\NearShare.exe"'
  Pop $0
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="NearShare desktop on private networks" dir=in action=allow program="$INSTDIR\NearShare.exe" protocol=TCP remoteip=localsubnet profile=private'
  Pop $0
  ${If} $0 != 0
    DetailPrint "NearShare firewall rule could not be created. Use the firewall action in the NearShare tray menu."
  ${EndIf}
!macroend

!macro customUnInstall
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="NearShare desktop on private networks" program="$INSTDIR\NearShare.exe"'
  Pop $0
!macroend
