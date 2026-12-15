# Run from an elevated PowerShell to allow the installed NearShare on trusted LANs.
# Use Remove-NearShareFirewall.ps1 to undo the rules for this executable.
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$Program,
    [ValidateRange(1,65535)][int]$TcpPort = 8787
)
$ErrorActionPreference = 'Stop'
$programPath = (Get-Item -LiteralPath $Program).FullName
if ([IO.Path]::GetFileName($programPath) -ine 'NearShare.exe') { throw 'Select the installed NearShare.exe.' }
$logFolder = Join-Path $env:LOCALAPPDATA 'NearShare'
$log = Join-Path $logFolder 'firewall.log'
$ruleSpecs = @(
    @{ Title = 'NearShare session'; Protocol = 'TCP'; Port = $TcpPort },
    @{ Title = 'NearShare discovery'; Protocol = 'UDP'; Port = 8788 }
)
if ($PSCmdlet.ShouldProcess($programPath, "Allow TCP $TcpPort and UDP 8788 on Private and Domain local subnets")) {
    New-Item -ItemType Directory -Path $logFolder -Force | Out-Null
    try {
        foreach ($entry in $ruleSpecs) {
            $existing = @(Get-NetFirewallRule -DisplayName $entry.Title -ErrorAction SilentlyContinue |
                Where-Object { (Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $_).Program -ieq $programPath })
            if ($existing.Count -eq 1) {
                $rule = $existing[0]
                $address = Get-NetFirewallAddressFilter -AssociatedNetFirewallRule $rule
                $port = Get-NetFirewallPortFilter -AssociatedNetFirewallRule $rule
                if ($rule.Enabled -eq 'True' -and $rule.Direction -eq 'Inbound' -and $rule.Action -eq 'Allow' -and
                    [string]$rule.Profile -eq 'Domain, Private' -and $address.RemoteAddress -eq 'LocalSubnet' -and
                    $port.Protocol -eq $entry.Protocol -and $port.LocalPort -eq [string]$entry.Port) { continue }
            }
            $properties = @{
                DisplayName = $entry.Title
                Program = $programPath
                Direction = 'Inbound'
                Action = 'Allow'
                Protocol = $entry.Protocol
                LocalPort = $entry.Port
                Profile = @('Private','Domain')
                RemoteAddress = 'LocalSubnet'
                Enabled = 'True'
            }
            $added = New-NetFirewallRule @properties
            try { $existing | Remove-NetFirewallRule }
            catch { $added | Remove-NetFirewallRule; throw }
        }
        Get-NetFirewallRule -DisplayName 'NearShare desktop on private networks' -ErrorAction SilentlyContinue |
            Where-Object { (Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $_).Program -ieq $programPath } |
            Remove-NetFirewallRule
        Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) Applied scoped TCP $TcpPort and discovery UDP 8788."
    } catch {
        Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) Could not apply Windows Firewall rules."
        throw
    }
}
