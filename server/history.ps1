$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding
$root = Join-Path $env:USERPROFILE '.claude'
Add-Type -ReferencedAssemblies 'System.Web.Extensions' -TypeDefinition @'
/* TRANSCRIPT_READER */
'@

$items = @(); $unchanged = @(); $renamed = @{}
$projects = Join-Path $root 'projects'
if (Test-Path $projects) {
  foreach ($file in Get-ChildItem "$projects\*\*.jsonl" -File) {
    if ($file.BaseName -notmatch '^[a-f0-9-]{36}$') { continue }
    $known = $request.known.($file.BaseName)
    $title = if ($request.titles) { $request.titles.($file.BaseName) }
    if (!$title -and $known -eq ($file.Length.ToString() + '|' + $file.LastWriteTimeUtc.ToString('o'))) { $unchanged += $file.BaseName; continue }
    $meta = [WorkbenchTranscript]::Read($file.FullName)
    if ($title -and $meta) {
      [WorkbenchTranscript]::Rename($file.FullName, $title)
      $file.Refresh()
      $meta[1] = $title
      $renamed[$file.BaseName] = $title
    }
    if ($meta) { $items += @{ id=$file.BaseName; cwd=$meta[0]; title=$meta[1]; preview=$meta[2]; lastUserAt=[long]$meta[3]; size=$file.Length; updatedAt=$file.LastWriteTimeUtc.ToString('o') } }
  }
}
ConvertTo-Json -Compress -Depth 4 -InputObject @{ sessions=$items; unchanged=$unchanged; renamed=$renamed }
