# Publishes this repo to GitHub and makes sure Pages is set up.
#
# Safe to re-run: it creates the repository only if `origin` is missing, and it
# enables Pages only if the site does not exist yet. Requires git and the GitHub
# CLI (gh), logged in. Works on Windows PowerShell 5.1 and PowerShell 7.
#
#   .\scripts\init-repo.ps1
#   .\scripts\init-repo.ps1 -Owner axnast -Name neravox

param(
  [string]$Owner = "axnast",
  [string]$Name = "neravox"
)

function Fail([string]$Message) {
  Write-Host "error: $Message" -ForegroundColor Red
  exit 1
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail "git is not on PATH." }
if (-not (Get-Command gh  -ErrorAction SilentlyContinue)) { Fail "GitHub CLI missing. Install: winget install GitHub.cli" }

# Native commands write progress to stderr; PowerShell 5.1 turns that into a
# terminating error when $ErrorActionPreference is Stop. Check exit codes instead.
gh auth status 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { Fail "Not logged in. Run: gh auth login" }

$remotes = @(git remote)
if ($remotes -notcontains "origin") {
  Write-Host "creating $Owner/$Name ..."
  gh repo create "$Owner/$Name" --public --source=. --remote=origin --push
  if ($LASTEXITCODE -ne 0) { Fail "gh repo create failed." }
} else {
  $url = (git remote get-url origin 2>&1 | Out-String).Trim()
  Write-Host "origin: $url"
  if ($url -notmatch [regex]::Escape("$Owner/$Name")) {
    Write-Host "warning: origin does not point at $Owner/$Name." -ForegroundColor Yellow
    Write-Host "         rename it with: gh repo rename $Name --repo $Owner/<current-name> --yes"
  }
  Write-Host "pushing ..."
  git push -u origin main 2>&1 | ForEach-Object { Write-Host $_ }
  if ($LASTEXITCODE -ne 0) { Fail "git push failed." }
}

gh api "repos/$Owner/$Name/pages" 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Host "enabling GitHub Pages (build: GitHub Actions) ..."
  gh api -X POST "repos/$Owner/$Name/pages" -f build_type=workflow 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Host "warning: could not enable Pages; do it in Settings > Pages." -ForegroundColor Yellow }
}

$site = "https://$($Owner.ToLower()).github.io/$Name/"
Write-Host ""
Write-Host "pushed. CI and Deploy are running."
Write-Host "site: $site"
Write-Host "runs: gh run list"
