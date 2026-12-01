# Run from the repo root in PowerShell. Requires git and the GitHub CLI (gh), already logged in.
param([string]$Name = "neravox", [string]$Owner = "axnast")

git init -b main
git add .
git commit -m "Neravox M0: scaffold, device probe, benchmark pipeline, CI and Pages deploy"
gh repo create "$Owner/$Name" --public --source=. --remote=origin --push

Write-Host ""
Write-Host "Next: enable Pages (Settings -> Pages -> Source: GitHub Actions),"
Write-Host "then close gate G0.7 in docs/gates/milestone-0.md."
