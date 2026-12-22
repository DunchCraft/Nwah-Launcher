# Nwah Launcher

[Download the latest Windows installer](https://github.com/DunchCraft/Nwah-Launcher/releases/latest). The installer is unsigned. For development, run npm ci and npm start from the repository root.

Run START_LAUNCHER.bat with Node LTS installed. Only install trusted games. Install can execute npm scripts. Settings including optional GitHub token are stored in plain JSON under %APPDATA%/nwah-launcher. Prefer a read-only, repository-scoped token.

## Setting up a separate distribution
Run once in PowerShell after confirming visibility and owner. For an organization change $owner before configuration.

~~~powershell
Set-Location 'E:\Repos\Nwah Launcher'
gh auth login
$owner = gh api user --jq .login
node configure.cjs $owner
npm.cmd ci
npm.cmd test
git add .
git commit -m "Initialize Nwah Launcher"
gh repo create "$owner/Nwah-Launcher" --public --source=. --remote=origin --push
gh api --method PUT "repos/$owner/Nwah-Launcher/actions/permissions/workflow" -f default_workflow_permissions=write -F can_approve_pull_request_reviews=false
~~~

Existing profiles can set Shared Remote Manifest URL to https://raw.githubusercontent.com/DunchCraft/Nwah-Launcher/main/games-manifest.json. Offline startup uses the bundled roster. Export each game in Settings and add the JSON object to games in games-manifest.json. Use unique alphanumeric IDs with hyphens. Publish only games you trust.
## Smoke tests

1. Run npm.cmd start. Verify three cards, profile persistence, window controls and tabs. Try a hosted game with its HTTPS URL in Entry File. Close the game and verify Running clears.
2. Link a standalone repo with a published ZIP. Preview, install and launch. Create a marker in Saves. Publish another tag, cancel a download, retry and verify the marker survives.
3. Paste a GitHub tree URL to a monorepo game. Choose branch delivery and verify only that folder installs. Change a sibling folder and sync, then change the game and sync. Only the second should offer an update.
4. Under the game folder push .launcher/launcher-icon.png (640x360), .launcher/launcher-hero.png (1920x1080) and .launcher/launcher.json with title and overview. Sync, replace images, sync again, disconnect and restart to verify caching.
5. Test a Python main.py and Vite project with build script on a machine with Python and npm on PATH. For Unity check .wasm.br response headers. Enable web isolation if required before launch.
6. After central setup run the first two commands below. Check Actions publishes Setup.exe, its .blockmap and latest.yml. Install 1.0.0 from Releases. Run the remaining commands, wait for the second release, reopen the installed launcher, click Update Ready and check the installed version is 1.0.1.

~~~powershell
git tag v1.0.0
git push origin v1.0.0
# After installing 1.0.0
npm.cmd version patch
git push origin main --follow-tags
~~~
