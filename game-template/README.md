# Publish your game in Nwah Launcher

**Send the maintainer a public GitHub release link.** Prepare two things first. Put your artwork on the repository branch and upload a playable Windows ZIP to GitHub Releases. Players get the game listing on startup or when they select **Sync**.

## 1. Copy the game template

Copy the entire `.launcher` folder from this template into your game repository. Include the leading dot. Replace the two sample images and edit `launcher.json` before committing. Remove optional files or fields you do not need.

~~~text
your-game/                         GitHub repository, default branch
  .launcher/
    launcher-icon.png              Sidebar game selector
    launcher-hero.png              Large showcase background
    launcher.json                  Optional game details
  ...your project files
~~~

| File | Recommended size | Composition |
| --- | --- | --- |
| [launcher-icon.png](.launcher/launcher-icon.png) | 640 × 360, 16:9 | Use a bold subject near the center. The title covers the bottom left and a status badge can cover the top right. Square 512 × 512 icons are cropped. |
| [launcher-hero.png](.launcher/launcher-hero.png) | 1920 × 1080, 16:9 | Place the main subject near the center right. Leave space for the title on the lower left and controls along the bottom. Edges may be cropped. |

Use lowercase filenames and real PNG, WebP or JPEG files. The launcher tries **.png → .webp → .jpg** inside `.launcher/`, then in the game root. Use one format per slot and remove older copies. Keep each file at or below **8 MiB** and **4096 pixels per side**. Use opaque artwork without baked-in buttons or titles. Commit the actual images so their raw GitHub URLs return image bytes. A shortcut, HTML preview page or Git LFS pointer cannot supply artwork.

## 2. Edit the game details

Open [launcher.json](.launcher/launcher.json) and replace the Orbit Rally example. Use UTF-8 JSON up to 64 KiB, with double quotes and no comments or trailing commas. All fields are optional. Delete this file if you want to use the central listing as supplied.

| Field | What to enter |
| --- | --- |
| title, genre | Display name and short category |
| heroSubtitle, seasonLabel, promoBadge | Optional short text for the showcase |
| executable | Entry path relative to the extracted game folder, such as `OrbitRally.exe` or `dist/index.html`. Omit to keep the maintainer’s entry or use automatic detection. |
| overview | Short description for Community |
| achievements | Array of objects with a title, desc and boolean unlocked. These are display values, not live game progress. |

Push the folder to the branch the launcher reads, usually `main`. Art and text can change independently of the playable ZIP. Files supplied only inside the ZIP will not appear on the store page.

## 3. Upload a playable ZIP

Export a working Windows build. Zip its contents together, keeping all runtime files. For example:

~~~text
OrbitRally-Windows.zip
  OrbitRally.exe
  OrbitRally_Data/
  UnityPlayer.dll
  ...other required files
~~~

Extract to an empty folder and launch the game there before publishing. A single outer folder is unwrapped automatically. For a browser build include the built `index.html` with all assets. Python games need Python on the player’s PATH.

Create a published GitHub Release and attach your ZIP as an asset. GitHub’s automatic source archives generally contain project files rather than the playable build. Keep the ZIP filename stable across versions.

## 4. Send this to the launcher maintainer

~~~text
Game title: Orbit Rally
Genre: Arcade Racing
Repository: https://github.com/OWNER/REPOSITORY
Windows ZIP link: https://github.com/OWNER/REPOSITORY/releases/download/v1.0.0/OrbitRally-Windows.zip
Entry inside the build: OrbitRally.exe
Artwork branch: main
Artwork folder: .launcher/
Update policy: Follow latest releases
~~~

For one game per repository, send the repository link so the maintainer can track new release tags. For several games in one repository, give each game its own stable release tag and unique ZIP name. Replace the ZIP under that tag when updating. Include the exact asset link if the release contains multiple ZIPs.

For a shared repository, a game can keep artwork under `Games/OrbitRally/.launcher/`. Tell the maintainer to set `"artSubpath": "Games/OrbitRally"` on the central entry. Leave `subpath` unset for a standalone playable ZIP. That field also changes which folder gets extracted.

## 5. Verify the listing

- [ ] Both image links open as images when signed out of GitHub.
- [ ] The ZIP is publicly downloadable and runs after extraction.
- [ ] After the maintainer adds the listing, select **Sync** and check the sidebar, hero and Community text.
- [ ] Choose **Install** and check that the button changes to **Launch**. Test the installed game.
- [ ] After replacing artwork, push the changes and sync again. Allow time for GitHub caching.

### What happens if artwork is missing?

| Available artwork | Sidebar | Showcase |
| --- | --- | --- |
| Both valid | Icon | Hero |
| Icon only | Icon | Icon scaled to fill |
| Hero only | Default card | Hero |
| Neither valid | Default card | Default background |

Defaults use bundled game art when available, otherwise a generated landscape. Invalid optional metadata is skipped. The launcher uses previously cached artwork when offline. A failed art check does not prevent installing a valid build.
