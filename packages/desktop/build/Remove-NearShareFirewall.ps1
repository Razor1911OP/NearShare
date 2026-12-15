# Run from an elevated PowerShell to remove NearShare rules for this installation.
[CmdletBinding(SupportsShouldProcess)]
param([Parameter(Mandatory)][string]$Program)
$ErrorActionPreference = 'Stop'
$programPath = [IO.Path]::GetFullPath($Program)
if ([IO.Path]::GetFileName($programPath) -ine 'NearShare.exe') { throw 'Specify the full path to NearShare.exe.' }
if ($PSCmdlet.ShouldProcess($programPath, 'Remove NearShare local-subnet rules')) {
    foreach ($name in @('NearShare desktop on private networks','NearShare session','NearShare discovery')) {
        Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue |
            Where-Object { (Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $_).Program -ieq $programPath } |
            Remove-NetFirewallRule
    }
    $logFolder = Join-Path $env:LOCALAPPDATA 'NearShare'
    New-Item -ItemType Directory -Path $logFolder -Force | Out-Null
    Add-Content -LiteralPath (Join-Path $logFolder 'firewall.log') -Value "$(Get-Date -Format o) Removed NearShare rules."
}
