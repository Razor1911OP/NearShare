!macro customInstall
  IfSilent nearshareFirewallDone
  MessageBox MB_YESNO|MB_ICONQUESTION "Allow NearShare on this local network?$\r$\n$\r$\nWindows Firewall will add two inbound rules for the installed NearShare.exe: TCP port 8787 for transfers and UDP port 8788 for discovery. Each rule applies to the local subnet on Private and Domain networks." IDNO nearshareFirewallDone
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall set rule name="NearShare session" program="$INSTDIR\NearShare.exe" new dir=in action=allow protocol=TCP localport=8787 remoteip=localsubnet profile=domain,private enable=yes'
  Pop $0
  ${If} $0 != 0
    nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="NearShare session" dir=in action=allow protocol=TCP localport=8787 remoteip=localsubnet profile=domain,private program="$INSTDIR\NearShare.exe" enable=yes'
    Pop $0
  ${EndIf}
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall set rule name="NearShare discovery" program="$INSTDIR\NearShare.exe" new dir=in action=allow protocol=UDP localport=8788 remoteip=localsubnet profile=domain,private enable=yes'
  Pop $0
  ${If} $0 != 0
    nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="NearShare discovery" dir=in action=allow protocol=UDP localport=8788 remoteip=localsubnet profile=domain,private program="$INSTDIR\NearShare.exe" enable=yes'
    Pop $0
  ${EndIf}
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="NearShare desktop on private networks" program="$INSTDIR\NearShare.exe"'
  Pop $0
  nearshareFirewallDone:
!macroend

!macro customUnInstall
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="NearShare desktop on private networks" program="$INSTDIR\NearShare.exe"'
  Pop $0
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="NearShare session" program="$INSTDIR\NearShare.exe"'
  Pop $0
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="NearShare discovery" program="$INSTDIR\NearShare.exe"'
  Pop $0
!macroend
