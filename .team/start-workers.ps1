# Starts the three workers as separate herdr panes in the lead's own tab, stacked on the right. Run by the lead, inside herdr.
param([string[]]$Roles = @('builder', 'evaluator', 'reviewer'), [string]$WorktreeRoot = 'C:/hacksmart/wt', [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$repo = 'C:/hacksmart/stationchalu'; $wt = $WorktreeRoot
# Blank personal keys; stop OpenCode loading the private ~/.claude/CLAUDE.md.
$clean = @('--env', 'GEMINI_API_KEY=', '--env', 'ELEVENLABS_API_KEY=', '--env', 'OPENCODE_DISABLE_CLAUDE_CODE=1')
$kind = @{ builder = 'opencode'; evaluator = 'opencode'; reviewer = 'agy' }
$launch = @{
  builder   = @('--standalone', '--auto')
  evaluator = @('--standalone', '--auto')
  reviewer  = @('--model', 'gemini-4-hydrogen-high', '--mode', 'auto', '--settings', "$repo/.team/config/agy-reviewer.json", '--add-dir', "$repo/.team/runs")
}
# First worker splits the lead pane to the right; the others stack below it.
$anchor = $null; $left = $Roles.Count
foreach ($r in $Roles) {
  $envs = $clean
  if ($kind[$r] -eq 'opencode') { $envs += @('--env', "OPENCODE_CONFIG=$repo/.team/config/opencode-$r.json") }
  # Second guard: the reviewer's git cannot push, whatever its permission mode does.
  if ($r -eq 'reviewer') { $envs += @('--env', 'GIT_CONFIG_COUNT=1', '--env', 'GIT_CONFIG_KEY_0=remote.origin.pushurl', '--env', 'GIT_CONFIG_VALUE_0=push-disabled-for-reviewer') }
  $split = @('pane', 'split')
  if ($anchor) { $split += @($anchor, '--direction', 'down', '--ratio', [string][math]::Round(1 / ($left + 1), 2)) } else { $split += @("$env:HERDR_PANE_ID", '--direction', 'right') }
  $split += @('--cwd', "$wt/$r", '--no-focus') + $envs; $left--
  if ($DryRun) { $anchor = "<above>"; "herdr $split"; "herdr agent start $r --kind $($kind[$r]) --pane <id> -- $($launch[$r])"; continue }
  if (-not (Test-Path "$wt/$r")) { git -C $repo worktree add --detach "$wt/$r" origin/main; if ($LASTEXITCODE) { throw "worktree $r" } }
  $out = herdr @split; if ($LASTEXITCODE) { throw "pane for $r" }
  $pane = ($out | ConvertFrom-Json).result.pane.pane_id; $anchor = $pane
  herdr agent start $r --kind $kind[$r] --pane $pane --timeout 60000 -- @($launch[$r])
  if ($LASTEXITCODE) { throw "agent $r did not start; read pane $pane" }
}
