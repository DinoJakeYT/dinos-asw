# Compiles bridge.cs and runs it. It reads commands on stdin and ends when Dinos ASW closes that pipe.
param([switch]$DryRun)
$ErrorActionPreference = 'Stop'
$refs = 'System', 'System.Core', 'System.Drawing', 'System.Windows.Forms', 'System.Speech', 'System.Web.Extensions', 'UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'
$paths = foreach ($name in $refs) { ([System.Reflection.Assembly]::LoadWithPartialName($name)).Location }
Add-Type -TypeDefinition (Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'bridge.cs')) -ReferencedAssemblies $paths
[DinosBridge]::Run([bool]$DryRun)
