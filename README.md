# Nwah Launcher

[Download the latest Windows installer](https://github.com/DunchCraft/Nwah-Launcher/releases/latest). The installer is unsigned.

Open the launcher, select **Slamway**, then choose **Install**. Once the Windows ZIP is unpacked, choose **Launch**. Use **Sync** to check for games and updates. The launcher also refreshes the library on startup and keeps the last valid list for offline use. Previously added manual slots are hidden. Their folders stay on disk.

## For game developers

[Read the game format guide](game-template/README.md) or [download the starter ZIP](https://raw.githubusercontent.com/DunchCraft/Nwah-Launcher/main/Nwah-Game-Template.zip). Replace the sample sidebar image, hero image and game details in `.launcher/`. Commit that folder on your game branch. Publish a playable ZIP to Releases, then send the maintainer the details from the guide.

## Add a game to the shared library

Maintainers manage [games-manifest.json](https://github.com/DunchCraft/Nwah-Launcher/edit/main/games-manifest.json) on main. Players receive the list without a new launcher release once GitHub refreshes its cache. Only include trusted games. Installation of source projects can execute npm scripts.

Use the import command in a local checkout with Node 22 or later. This example targets the existing Slamway entry. Replace the URL, title, genre and entry file for each new game.

~~~powershell
npm.cmd run import-game -- "https://github.com/shadowhaven123-arch/moogames/releases/download/slamway" "Slamway" "Arcade Racing" "Slamway.exe"
npm.cmd test
git diff -- games-manifest.json
git add games-manifest.json
git commit -m "Update shared game library"
git push origin main
~~~

- Use a public repository URL to follow its latest release with a stable ZIP filename. Use a release tag link to track a specific game in a shared repository. For multiple ZIPs, use the complete Windows ZIP download URL.
- The importer uses the title to create a stable ID. Reimporting the same ID and repository updates the entry. Keep IDs stable when editing titles so installations stay linked. Append --dry-run to preview a match.
- For direct GitHub edits, copy a game object in the games array. Change id, title, genre, repo, executable and assetName. Match assetKeyword to assetName for older clients. Omit releaseTag to follow new releases. For a branch build use delivery "branch-zip", branch and optional subpath, omitting releaseTag and assetName.
- Developers can place launcher-icon.png, launcher-hero.png and launcher.json in .launcher/ on their game branch. WebP and JPG are supported too.

## Development

Run npm ci, npm test and npm start. Use .\node_modules\.bin\electron.cmd smoke.cjs for a temporary profile test of library sync and offline fallback. Add --install-slamway to download and extract the Windows build without running it. Optional GitHub tokens are stored locally in plain JSON. Use a read-only token.

## Publish the launcher

Commit changes, run npm.cmd version patch and git push origin main --follow-tags. The tag triggers the Windows release workflow. Verify the installer, blockmap and latest.yml on the release page. Start the previous installed build and select Update Ready to verify restart.
