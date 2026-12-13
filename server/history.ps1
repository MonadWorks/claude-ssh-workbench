$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding
$root = Join-Path $env:USERPROFILE '.claude'
Add-Type -ReferencedAssemblies 'System.Web.Extensions' -TypeDefinition @'
/* TRANSCRIPT_READER */
'@

# Claude can switch conversations inside the same long-lived terminal. Resolve
# its current session record against the workbench worker that launched it.
$bindings = @()
$registry = Join-Path $root 'sessions'
if (Test-Path $registry) {
  $processes = @{}
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='claude.exe'" | ForEach-Object { $processes[[int]$_.ProcessId] = $_ }
  foreach ($f in Get-ChildItem $registry -Filter '*.json' -File) {
    try { $record = Get-Content -Raw -Encoding UTF8 $f.FullName | ConvertFrom-Json } catch { continue }
    $child = $processes[[int]$record.pid]
    if (!$child -or $child.Name -ne 'claude.exe' -or $record.sessionId -notmatch '^[a-f0-9-]{36}$') { continue }
    $parent = $processes[[int]$child.ParentProcessId]
    if (!$parent -or $parent.Name -ne 'powershell.exe' -or $parent.CommandLine -notmatch '-EncodedCommand\s+([A-Za-z0-9+/=]+)') { continue }
    try { $worker = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($matches[1])) } catch { continue }
    if (!$worker.Contains('$cliArgs+=(''--resume=''+$id)')) { continue }
    if ($worker -match "\x24terminalId='([a-f0-9-]{36})'" -or $worker -match "\x24id='([a-f0-9-]{36})'") {
      $bindings += @{terminalId=$matches[1]; id=$record.sessionId; cwd=$record.cwd}
    }
  }
}

$items = @(); $unchanged = @()
$projects = Join-Path $root 'projects'
if (Test-Path $projects) {
  foreach ($file in Get-ChildItem "$projects\*\*.jsonl" -File | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 100) {
    if ($file.BaseName -notmatch '^[a-f0-9-]{36}$') { continue }
    $known = $request.known.($file.BaseName)
    if ($known -eq ($file.Length.ToString() + '|' + $file.LastWriteTimeUtc.ToString('o'))) { $unchanged += $file.BaseName; continue }
    $meta = [WorkbenchTranscript]::Read($file.FullName)
    if ($meta) { $items += @{ id=$file.BaseName; cwd=$meta[0]; title=$meta[1]; preview=$meta[2]; size=$file.Length; updatedAt=$file.LastWriteTimeUtc.ToString('o') } }
  }
}
ConvertTo-Json -Compress -Depth 4 -InputObject @{ sessions=$items; unchanged=$unchanged; bindings=$bindings }
