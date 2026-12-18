param([string]$Docx, [string]$Pdf)
$ErrorActionPreference = 'Stop'
$docx = [System.IO.Path]::GetFullPath($Docx)
$pdf = [System.IO.Path]::GetFullPath($Pdf)
$dir = Split-Path -Parent $pdf
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$app = $null
try {
  $app = New-Object -ComObject KWPS.Application
  try { $app.Visible = $false } catch {}
  try { $app.DisplayAlerts = 0 } catch {}
  $doc = $app.Documents.Open($docx, $false, $true)
  $doc.SaveAs2($pdf, 17)
  try { $doc.Close(0) } catch {}
  try { $app.Quit() } catch {}
  Write-Output ("OK " + $pdf)
} catch {
  try { if ($app) { $app.Quit() } } catch {}
  Write-Output ("FAIL " + $_.Exception.Message)
  exit 1
}