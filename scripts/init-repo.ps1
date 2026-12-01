# Run from the repo root in PowerShell. Requires git and the GitHub CLI (gh), already logged in.
param([string]$Name = "topopt-web", [string]$Owner = "axnast")

git init -b main
git add .
git commit -m "Scaffold: Vite + TypeScript + WebGPU smoke test, docs, CI"
gh repo create "$Owner/$Name" --public --source=. --remote=origin --push
