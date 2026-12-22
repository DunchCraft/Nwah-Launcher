const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const { spawn, execFile, exec } = require('child_process');

app.setPath('userData',path.join(app.getPath('appData'),'nwah-launcher'));
const log=require('electron-log/main');
log.errorHandler.startCatching();
Object.assign(console,log.functions);
let extractZip = null;
try {
  extractZip = require('extract-zip');
} catch (_) {
  extractZip = null;
}

let mainWindow = null;
const activeLocalServers = new Map(); // rootDir -> Promise<string baseUrl>

function handle(channel,fn){
  ipcMain.handle(channel,(event,...args)=>{
    if(event.senderFrame !== mainWindow.webContents.mainFrame) throw Error('Unauthorized frame');
    return fn(event,...args);
  });
}
function getSettingsPath() {
  return path.join(app.getPath('userData'), 'launcher-settings.json');
}

function defaultManifest(){
 const owner=require('./package.json').nwahOwner || process.env.NWAH_OWNER;
 return owner && owner!=='UNCONFIGURED'?'https://raw.githubusercontent.com/'+owner+'/Nwah-Launcher/main/games-manifest.json':'';
}
function getDefaultSettings() {
  return {
    username: 'NWAH_01',
    installDir: path.join(app.getPath('userData'), 'InstalledGames'),
    manifestUrl: defaultManifest(),
    githubToken: '',
    gameOverrides: {},
    customGames: []
  };
}

function loadSettings() {
  const defaults = getDefaultSettings();
  try {
    const p = getSettingsPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      return { ...defaults, ...parsed };
    }
  } catch (err) {
    console.error('Failed to read settings:', err);
  }
  return defaults;
}

function saveSettings(nextSettings) {
  const merged = { ...loadSettings(), ...nextSettings };
  fs.mkdirSync(path.dirname(getSettingsPath()), { recursive: true });
  fs.writeFileSync(getSettingsPath(), JSON.stringify(merged, null, 2), 'utf-8');
  return merged;
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 760,
    minWidth: 1024,
    minHeight: 640,
    frame: false,
    backgroundColor: '#090b10',
    title: 'Nwah Launcher',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox:true, nodeIntegration: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  mainWindow.webContents.on('will-navigate', e=>e.preventDefault());
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));
}

app.whenReady().then(() => {
  if(!fs.existsSync(getSettingsPath())) saveSettings({});
  createMainWindow();
  if(app.isPackaged){
    log.info('Starting Nwah Launcher',app.getVersion());
    const {autoUpdater}=require('electron-updater');
    autoUpdater.logger=log;
    let ready=false;
    handle('restart',()=>{if(ready)autoUpdater.quitAndInstall()});
    autoUpdater.on('download-progress',p=>mainWindow.webContents.send('upgrade',Math.floor(p.percent)));
    autoUpdater.on('update-downloaded',()=>{ready=true;mainWindow.webContents.send('upgrade','ready')});
    const check=()=>autoUpdater.checkForUpdates().catch(e=>log.warn(e.message));
    mainWindow.webContents.once('did-finish-load',check);
    setInterval(check,4*3600000).unref();
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  for (const srvPromise of activeLocalServers.values()) {
    Promise.resolve(srvPromise).then((s) => s && s.server && s.server.close()).catch(() => {});
  }
  if (process.platform !== 'darwin') app.quit();
});

// ---------------- GITHUB URL & SUBFOLDER PARSER ----------------

function parseGitHubRepo(rawRepo, fallbackBranch = 'main', explicitSubpath = '') {
  const cleanBranch = (fallbackBranch || 'main').trim() || 'main';
  const cleanExplicitSub = String(explicitSubpath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');

  if (!rawRepo || !String(rawRepo).trim()) {
    return { repoSlug: '', branch: cleanBranch, subpath: cleanExplicitSub, entryHint: '' };
  }

  let cleaned = String(rawRepo)
    .trim()
    .split('?')[0]
    .split('#')[0]
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) {
    return { repoSlug: '', branch: cleanBranch, subpath: cleanExplicitSub, entryHint: '' };
  }

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  const repoSlug = `${owner}/${repo}`;
  const rest = parts.slice(2);

  let branch = cleanBranch;
  let urlSubpath = '';
  let entryHint = '';

  const reservedTabs = ['releases', 'issues', 'pulls', 'actions', 'wiki', 'security', 'pulse', 'commits', 'tags', 'branches'];

  if (rest.length >= 2 && (rest[0] === 'tree' || rest[0] === 'blob')) {
    const mode = rest[0];
    branch = decodeURIComponent(rest[1]) || cleanBranch;
    const tail = rest.slice(2).map((seg) => decodeURIComponent(seg));

    if (mode === 'blob' && tail.length > 0) {
      const last = tail[tail.length - 1];
      if (/\.[a-z0-9]+$/i.test(last)) {
        entryHint = last;
        urlSubpath = tail.slice(0, -1).join('/');
      } else {
        urlSubpath = tail.join('/');
      }
    } else {
      urlSubpath = tail.join('/');
    }
  } else if (rest.length >= 1 && !reservedTabs.includes(rest[0].toLowerCase())) {
    urlSubpath = rest.map((seg) => decodeURIComponent(seg)).join('/');
  }

  return {
    repoSlug,
    branch,
    subpath: cleanExplicitSub || urlSubpath,
    entryHint
  };
}

// ---------------- HTTP / GITHUB HELPERS ----------------


async function request(url,token,headers={},signal=AbortSignal.timeout(15000)){
 for(let i=0;i<8;i++){
  const u=new URL(url);
  if(u.protocol!=='https:')throw Error('HTTPS required');
  const auth=token && ['api.github.com','raw.githubusercontent.com'].includes(u.hostname);
  const r=await fetch(u,{signal,redirect:'manual',headers:{...headers,...(auth?{Authorization:'Bearer '+token}:{})}});
  if(r.status===304||r.ok)return r;
  await r.body?.cancel();
  if(!r.headers.has('location'))throw Object.assign(Error('HTTP '+r.status),{statusCode:r.status});
  url=new URL(r.headers.get('location'),u);
  token='';
 }
 throw Error('Too many redirects');
}
async function fetchJson(url,token){
 const dir=path.join(app.getPath('userData'),'Responses');
 fs.mkdirSync(dir,{recursive:true});
 const key=require('crypto').createHash('sha256').update(url+'|'+(token||'')).digest('hex');
 const file=path.join(dir,key);
 let prior;
 try{prior=JSON.parse(fs.readFileSync(file))}catch{}
 const r=await request(url,token,prior?.etag?{'If-None-Match':prior.etag}:{});
 if(r.status===304)return prior.data;
 const data=await r.json();
 fs.writeFileSync(file,JSON.stringify({etag:r.headers.get('etag'),data}));
 return data;
}
async function downloadFile(url,dest,token,progress,asset,signal){
 const r=await request(url,token,asset?{Accept:'application/octet-stream'}:{},signal);
 const length=Number(r.headers.get('content-length'));
 let bytes=0,last=0;
 await require('stream/promises').pipeline(r.body,async function*(chunks){
   for await(const chunk of chunks){
     bytes+=chunk.length;
     if(Date.now()-last>120){last=Date.now();progress(length?Math.min(95,Math.round(bytes*95/length)):0)}
     yield chunk;
   }
 },fs.createWriteStream(dest),{signal});
}
function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function getGameInstallDir(settings, gameId) {
  if(!/^[a-z0-9][a-z0-9_-]{0,95}$/i.test(gameId)||typeof gameId!=='string')throw Error('Invalid slot');
  return path.join(settings.installDir, gameId);
}

function readLocalInstallMeta(gameDir) {
  const metaPath = path.join(gameDir, 'installed.json');
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
  } catch (_) {
    return null;
  }
}

// ---------------- FILE DISCOVERY & ARCHIVE HELPERS ----------------

const IGNORED_DIRS = new Set(['__macosx', '.git', 'node_modules', '.vs', '.idea']);
const IGNORED_EXES = new Set([
  'unitycrashhandler64.exe',
  'unitycrashhandler32.exe',
  'unins000.exe',
  'crashpad_handler.exe',
  'ue4prereqsetup_x64.exe',
  'ueprereqsetup_x64.exe'
]);

function findFileRecursive(baseDir, targetName, maxDepth = 4, currentDepth = 0) {
  if (!targetName || !fs.existsSync(baseDir) || currentDepth > maxDepth) return null;
  const cleanTarget = targetName.replace(/\\/g, '/').replace(/^\/+/, '');

  // Direct relative path check first (e.g. "dist/index.html" or "Build/Slamway.exe")
  if(cleanTarget.split('/').includes('..')||cleanTarget.includes(':'))return null;
  if (cleanTarget.includes('/')) {
    const candidate = path.join(baseDir, ...cleanTarget.split('/'));
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  const baseName = path.basename(cleanTarget).toLowerCase();
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase() === baseName) {
      return path.join(baseDir, entry.name);
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !IGNORED_DIRS.has(entry.name.toLowerCase())) {
      const found = findFileRecursive(path.join(baseDir, entry.name), baseName, maxDepth, currentDepth + 1);
      if (found) return found;
    }
  }
  return null;
}

function findAnyExecutable(baseDir, maxDepth = 3, currentDepth = 0) {
  if (!fs.existsSync(baseDir) || currentDepth > maxDepth) return null;
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe') && !IGNORED_EXES.has(entry.name.toLowerCase())) {
      return path.join(baseDir, entry.name);
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory() && !IGNORED_DIRS.has(entry.name.toLowerCase())) {
      const found = findAnyExecutable(path.join(baseDir, entry.name), maxDepth, currentDepth + 1);
      if (found) return found;
    }
  }
  return null;
}

function findBestHtmlEntry(baseDir) {
  if (!fs.existsSync(baseDir)) return null;
  // Prefer compiled web bundles first (dist/index.html, build/index.html, WebGL/index.html), then root index.html
  const priorityCandidates = [
    path.join(baseDir, 'dist', 'index.html'),
    path.join(baseDir, 'build', 'index.html'),
    path.join(baseDir, 'public', 'index.html'),
    path.join(baseDir, 'index.html')
  ];
  for (const p of priorityCandidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }

  // Next look for any .html file at root or 2 levels deep
  const scanHtml = (dir, depth) => {
    if (depth > 3 || !fs.existsSync(dir)) return null;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    // Prefer index.html first in subfolders
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase() === 'index.html') return path.join(dir, e.name);
    }
    for (const e of entries) {
      if (e.isFile() && /\.html?$/i.test(e.name)) return path.join(dir, e.name);
    }
    for (const e of entries) {
      if (e.isDirectory() && !IGNORED_DIRS.has(e.name.toLowerCase())) {
        const hit = scanHtml(path.join(dir, e.name), depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };

  return scanHtml(baseDir, 0);
}

function findBestPythonEntry(baseDir, preferredTitle = '') {
  if (!fs.existsSync(baseDir)) return null;
  const slug = String(preferredTitle || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const pyFiles = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.py'));
  if (!pyFiles.length) return null;

  const preferredNames = ['main.py', 'game.py', 'app.py', 'run.py', `${slug}.py`];
  for (const name of preferredNames) {
    const match = pyFiles.find((f) => f.name.toLowerCase() === name);
    if (match) return path.join(baseDir, match.name);
  }
  return path.join(baseDir, pyFiles[0].name);
}

async function extractArchive(zipPath, targetDir) {
  if (extractZip) {
    await extractZip(zipPath,{dir:targetDir,onEntry(entry){
      if((entry.externalFileAttributes>>>28)===10)throw Error('Archive symlinks unsupported');
    }});
    return;
  }
  await new Promise((resolve, reject) => {
    execFile('tar', ['-xf', zipPath, '-C', targetDir], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function getUnwrappedRoot(stagingDir) {
  let current = stagingDir;
  // GitHub zipballs always wrap files in a single "<owner>-<repo>-<sha>" folder
  const entries = fs.readdirSync(current, { withFileTypes: true })
    .filter((e) => !['__MACOSX', '.DS_Store'].includes(e.name));
  if (entries.length === 1 && entries[0].isDirectory()) {
    current = path.join(current, entries[0].name);
  }
  return current;
}

function resolveSubpathCaseInsensitive(rootDir, subpath) {
  if (!subpath || !subpath.trim()) return rootDir;
  const segments = subpath.replace(/\\/g, '/').split('/').filter(Boolean);
  let current = rootDir;

  for (const seg of segments) {
    if (!fs.existsSync(current)) return null;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    const exact = entries.find((e) => e.isDirectory() && e.name === seg);
    const ci = exact || entries.find((e) => e.isDirectory() && e.name.toLowerCase() === seg.toLowerCase());
    if (!ci) return null;
    current = path.join(current, ci.name);
  }
  return current;
}

function copyDirectoryContents(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === '__MACOSX') continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    fs.cpSync(srcPath, destPath, { recursive: true, force: true });
  }
}

function needsNodeWebBuild(gameDir) {
  const pkgPath = path.join(gameDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;
  if (findAnyExecutable(gameDir)) return false;
  if (fs.existsSync(path.join(gameDir, 'dist', 'index.html')) || fs.existsSync(path.join(gameDir, 'build', 'index.html'))) {
    return false;
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    if (!pkg.scripts || !pkg.scripts.build) return false;
    // Check if root index.html is missing or points to unbundled /src/ TypeScript/JSX/Vue modules
    const rootHtml = path.join(gameDir, 'index.html');
    if (!fs.existsSync(rootHtml)) return true;
    const htmlText = fs.readFileSync(rootHtml, 'utf-8');
    if (/src=["']\/?src\/|\.(tsx|jsx|ts|vue)["']/i.test(htmlText)) return true;
  } catch (_) {}
  return false;
}

function runShellCommand(cmd, cwd) {
  return new Promise((resolve, reject) => {
    exec(cmd, { cwd, maxBuffer: 1024 * 1024 * 10 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || stdout || err.message));
      else resolve(stdout);
    });
  });
}

// ---------------- LOCAL HTTP SERVER FOR HTML5 / WEBGL GAMES ----------------

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.data': 'application/octet-stream',
  '.pck': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8'
};

function startLocalWebServer(serveRoot) {
  const normalizedRoot = path.resolve(serveRoot);
  if (activeLocalServers.has(normalizedRoot)) {
    return activeLocalServers.get(normalizedRoot);
  }

  const serverPromise = new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
        if (!relPath) relPath = 'index.html';

        let absPath = path.resolve(normalizedRoot, relPath);
        // Prevent path traversal outside serveRoot
        if (!absPath.startsWith(normalizedRoot+path.sep)) {
          res.writeHead(403);
          return res.end('Forbidden');
        }

        if (fs.existsSync(absPath) && fs.statSync(absPath).isDirectory()) {
          absPath = path.join(absPath, 'index.html');
        }

        if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
          res.writeHead(404);
          return res.end('Not Found');
        }

        const headers = {
          ...(loadSettings().isolate?{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}:{}),
          'Cache-Control': 'no-cache'
        };

        // Support Unity WebGL pre-compressed .br and .gz assets automatically
        let ext = path.extname(absPath).toLowerCase();
        if (ext === '.br') {
          headers['Content-Encoding'] = 'br';
          const innerExt = path.extname(absPath.slice(0, -3)).toLowerCase();
          headers['Content-Type'] = MIME_TYPES[innerExt] || 'application/octet-stream';
        } else if (ext === '.gz') {
          headers['Content-Encoding'] = 'gzip';
          const innerExt = path.extname(absPath.slice(0, -3)).toLowerCase();
          headers['Content-Type'] = MIME_TYPES[innerExt] || 'application/octet-stream';
        } else {
          headers['Content-Type'] = MIME_TYPES[ext] || 'application/octet-stream';
        }

        res.writeHead(200, headers);
        fs.createReadStream(absPath).pipe(res);
      } catch (e) {
        res.writeHead(500);
        res.end(String(e.message || e));
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
    server.on('error', (err) => {
      activeLocalServers.delete(normalizedRoot);
      reject(err);
    });
  });

  activeLocalServers.set(normalizedRoot, serverPromise);
  return serverPromise;
}

// ---------------- IPC HANDLERS ----------------

ipcMain.on('window:minimize', () => mainWindow && mainWindow.minimize());
ipcMain.on('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('window:close', () => mainWindow && mainWindow.close());

handle('settings:get', () => loadSettings());
handle('settings:save', (_, partial) => saveSettings(partial));

handle('dialog:pickDirectory', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

handle('shell:openExternal', async (_, url) => {
  if (url && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
  }
});

handle('manifest:load', async () => {
  const settings = loadSettings();
  let manifest = null;

  if (settings.manifestUrl && settings.manifestUrl.trim()) {
    try {
      manifest = await fetchJson(settings.manifestUrl.trim(), null);
      if(!Array.isArray(manifest?.games)||!manifest.games.length)manifest=null;
    } catch (err) {
      console.warn('Remote manifest fetch failed, falling back to local:', err.message);
    }
  }

  if (!manifest) {
    const localPath = path.join(__dirname, 'games-manifest.json');
    manifest = JSON.parse(fs.readFileSync(localPath, 'utf-8'));
  }

  const overrides = settings.gameOverrides || {};
  const hiddenIds = new Set(settings.removedGameIds || []);

  const mergedGames = (manifest.games || [])
    .filter((g) => !hiddenIds.has(g.id))
    .map((g) => ({
      ...g,
      ...(overrides[g.id] || {})
    }));

  for (const custom of settings.customGames || []) {
    if (!hiddenIds.has(custom.id) && !mergedGames.some((g) => g.id === custom.id)) {
      mergedGames.push({
        ...custom,
        ...(overrides[custom.id] || {})
      });
    }
  }

  return {
    ...manifest,
    games: mergedGames.map(g=>({...g,...cachedArt(g)})),
    settings
  };
});

async function checkBranchCommitBuild(repoSlug, requestedBranch, subpath, settings, localMeta, game) {
  let branch = requestedBranch || 'main';
  let commitObj = null;

  const tryFetchBranchCommit = async (targetBranch) => {
    if (subpath) {
      const list = await fetchJson(
        `https://api.github.com/repos/${repoSlug}/commits?sha=${encodeURIComponent(targetBranch)}&path=${encodeURIComponent(subpath)}&per_page=1`,
        settings.githubToken
      );
      if (Array.isArray(list) && list.length > 0) return list[0];
    }
    return await fetchJson(
      `https://api.github.com/repos/${repoSlug}/commits/${encodeURIComponent(targetBranch)}`,
      settings.githubToken
    );
  };

  try {
    commitObj = await tryFetchBranchCommit(branch);
  } catch (err) {
    // If branch "main" returned 404/422, probe the repo metadata to see if default_branch is "master" (or if repo itself 404s / is private)
    const repoMeta = await fetchJson(`https://api.github.com/repos/${repoSlug}`, settings.githubToken);
    if (repoMeta && repoMeta.default_branch && repoMeta.default_branch !== branch) {
      branch = repoMeta.default_branch;
      commitObj = await tryFetchBranchCommit(branch);
    } else {
      throw err;
    }
  }

  const shortSha = (commitObj.sha || '').slice(0, 7);
  const commitMsg = (commitObj.commit && commitObj.commit.message) || 'Latest branch build';
  const commitDate = commitObj.commit && commitObj.commit.author ? commitObj.commit.author.date : '';
  const isInstalled = Boolean(localMeta && localMeta.version);
  const updateAvailable = isInstalled && localMeta.version !== shortSha;
  const subLabel = subpath ? ` (subfolder \`/${subpath}\`)` : '';

  return {
    installed: isInstalled,
    installedVersion: isInstalled ? localMeta.version : null,
    remoteVersion: shortSha,
    resolvedRepoSlug: repoSlug,
    resolvedBranch: branch,
    resolvedSubpath: subpath,
    updateAvailable,
    downloadUrl: `https://api.github.com/repos/${repoSlug}/zipball/${commitObj.sha}`,
    isApiAsset: false,
    sizeLabel: subpath ? `/${subpath.toUpperCase()}` : (game.estimatedSize || 'BRANCH ZIP'),
    patchNotes: `### Latest Commit (${shortSha}) on \`${branch}\`${subLabel}\n${commitDate ? `*${new Date(commitDate).toLocaleString()}*\n\n` : ''}${commitMsg}`,
    isDemo: false
  };
}


function artDir(game){
 getGameInstallDir(loadSettings(),game.id);
 return path.join(app.getPath('userData'),'ArtCache',game.id);
}
function cachedArt(game){
 try{
  const dir=artDir(game), meta=JSON.parse(fs.readFileSync(path.join(dir,'art-meta.json')));
  if(meta.source!==JSON.stringify([game.repo,game.branch,game.subpath]))return {};
  const page=meta.page;
  for(const key of ['coverImage','heroImage']){
   const file=meta[key];
   if(file)page[key]='data:image/'+file.split('.').pop()+';base64,'+fs.readFileSync(path.join(dir,file),'base64');
  }
  return page;
 }catch{return {}}
}
async function artResolver(game,status,preview=false){
 const {repoSlug,branch,subpath}=parseGitHubRepo(game.repo,game.branch,game.subpath);
 if(!repoSlug||status.error)return cachedArt(game);
 const dir=artDir(game),token=loadSettings().githubToken;
 const base='https://raw.githubusercontent.com/'+repoSlug+'/'+[status.resolvedBranch||branch,...(subpath||'').split('/')].filter(Boolean).map(encodeURIComponent).join('/')+'/';
 const page={},meta={source:JSON.stringify([game.repo,game.branch,game.subpath]),version:status.remoteVersion,page};
 async function probe(key,names){
  for(const prefix of ['.launcher/',''])for(const name of names){
   try{
    const r=await request(base+prefix+name,token);
    if(!key){
     const json=await r.json();
     for(const k of ['title','genre','heroSubtitle','seasonLabel','promoBadge','overview','executable'])
       if(typeof json[k]==='string')page[k]=json[k];
     if(Array.isArray(json.achievements))page.achievements=json.achievements.filter(a=>a&&typeof a.title==='string');
    }else{
     const bytes=Buffer.from(await r.arrayBuffer());
     if(require('electron').nativeImage.createFromBuffer(bytes).isEmpty())continue;
     if(preview)page[key]='data:image/'+name.split('.').pop()+';base64,'+bytes.toString('base64');
     else fs.writeFileSync(path.join(dir,meta[key]=name),bytes);
    }
    return;
   }catch(e){if(e.statusCode!==404)throw e}
  }
 }
 if(!preview)fs.mkdirSync(dir,{recursive:true});
 const names=k=>['png','webp','jpg'].map(ext=>'launcher-'+k+'.'+ext);
 await Promise.all([probe('coverImage',names('icon')),probe('heroImage',names('hero')),probe(null,['launcher.json'])]);
 if(!meta.heroImage)meta.heroImage=meta.coverImage;
 if(preview)return page;
 fs.writeFileSync(path.join(dir,'art-meta.json'),JSON.stringify(meta));
 return cachedArt(game);
}
handle('github:checkGame',async(_,game)=>{
 const status=await checkGame(game);
 try{status.page=await artResolver(game,status)}catch(e){log.warn(e.message);status.page=cachedArt(game)}
 return status;
});
async function checkGame(game){
  const settings = loadSettings();
  const gameDir = getGameInstallDir(settings, game.id);
  const localMeta = readLocalInstallMeta(gameDir);

  if (game.launchType === 'web-url' && game.webUrl) {
    return {
      installed: true,
      installedVersion: game.fallbackVersion || 'LIVE',
      remoteVersion: game.fallbackVersion || 'LIVE',
      updateAvailable: false,
      sizeLabel: 'WEB BUILD',
      patchNotes: game.defaultPatchNotes || 'Live hosted web build.',
      isDemo: false
    };
  }

  if (!game.repo || !game.repo.trim()) {
    const remoteVer = game.fallbackVersion || '1.0.0';
    const isInstalled = Boolean(localMeta && localMeta.version);
    const hasUpdate = isInstalled && localMeta.version !== remoteVer;
    return {
      installed: isInstalled,
      installedVersion: isInstalled ? localMeta.version : null,
      remoteVersion: remoteVer,
      updateAvailable: hasUpdate,
      sizeLabel: game.estimatedSize || '1.0 GB',
      patchNotes: game.defaultPatchNotes || 'Link a GitHub repository in Settings to pull live release notes.',
      isDemo: true
    };
  }

  const parsed = parseGitHubRepo(game.repo, game.branch, game.subpath);
  if (!parsed.repoSlug) {
    return {
      installed: Boolean(localMeta && localMeta.version),
      installedVersion: localMeta ? localMeta.version : null,
      remoteVersion: 'INVALID URL',
      updateAvailable: false,
      sizeLabel: '--',
      error: `Invalid GitHub repository "${game.repo}". Use owner/repo or a full https://github.com/owner/repo URL.`,
      patchNotes: `### Invalid GitHub Link\nCould not parse \`${game.repo}\`. Enter \`owner/repo\` or paste the full GitHub URL.`,
      isDemo: false
    };
  }

  const { repoSlug, branch, subpath } = parsed;

  try {
    // Subfolder links (/tree/main/Slamway) or explicit branch-zip mode use branch commit zipballs directly
    if (game.delivery === 'branch-zip') {
      return await checkBranchCommitBuild(repoSlug, branch, subpath, settings, localMeta, game);
    }

    // Otherwise check GitHub Releases first, and automatically fall back to Branch Zip if no Releases exist!
    const releases = await fetchJson(
      `https://api.github.com/repos/${repoSlug}/releases?per_page=5`,
      settings.githubToken
    );

    if (!Array.isArray(releases) || releases.length === 0) {
      return await checkBranchCommitBuild(repoSlug, branch, subpath, settings, localMeta, game);
    }

    const latest = releases[0];
    const keyword = (game.assetKeyword || '.zip').toLowerCase();
    const asset = (latest.assets || []).find((a) => a.name.toLowerCase().includes(keyword))
      || (latest.assets || []).find((a) => a.name.toLowerCase().endsWith('.zip'));

    const downloadUrl = asset
      ? (settings.githubToken ? asset.url : asset.browser_download_url)
      : latest.zipball_url;

    const isApiAsset = Boolean(asset && settings.githubToken);
    const sizeLabel = asset && asset.size ? formatBytes(asset.size) : (game.estimatedSize || 'SOURCE ZIP');
    const remoteVersion = latest.tag_name || latest.name || '1.0.0';
    const isInstalled = Boolean(localMeta && localMeta.version);
    const updateAvailable = isInstalled && localMeta.version !== remoteVersion;

    const combinedNotes = releases
      .slice(0, 3)
      .map((r) => `### ${r.name || r.tag_name} (${r.tag_name})\n${r.body || '*No release notes provided.*'}`)
      .join('\n\n---\n\n');

    return {
      installed: isInstalled,
      installedVersion: isInstalled ? localMeta.version : null,
      remoteVersion,
      resolvedRepoSlug: repoSlug,
      resolvedBranch: branch,
      resolvedSubpath: subpath,
      releaseName: latest.name || latest.tag_name,
      updateAvailable,
      downloadUrl,
      isApiAsset,
      sizeLabel,
      patchNotes: combinedNotes,
      isDemo: false
    };
  } catch (err) {
    const is404 = err.statusCode === 404 || String(err.message).includes('404');
    const friendlyError = is404
      ? `GitHub returned 404 for "${repoSlug}". Make sure the repository is set to Public on GitHub (or add a GitHub Token in Launcher & Auth if it is Private).`
      : `GitHub API error for "${repoSlug}": ${err.message}`;

    return {
      installed: Boolean(localMeta && localMeta.version),
      installedVersion: localMeta ? localMeta.version : null,
      remoteVersion: localMeta ? localMeta.version : 'SYNC ERROR',
      resolvedRepoSlug: repoSlug,
      resolvedBranch: branch,
      resolvedSubpath: subpath,
      updateAvailable: false,
      sizeLabel: game.estimatedSize || '--',
      patchNotes: `### GitHub Sync Error for \`${repoSlug}\`${subpath ? ` (\`/${subpath}\`)` : ''}\n${friendlyError}`,
      error: friendlyError,
      isDemo: false
    };
  }
}
const installs=new Map();
handle('cancel',(_,id)=>installs.get(id)?.abort());
function swap(next,live,backup){
 function move(from,to){
  for(let attempt=0;;attempt++){
   try{return fs.renameSync(from,to)}
   catch(error){
    if(attempt>=5 || !['EPERM','EBUSY','EACCES'].includes(error.code))throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20*(attempt+1));
   }
  }
 }
 if(!fs.statSync(next).isDirectory())throw Error('Missing stage');
 fs.mkdirSync(path.dirname(backup),{recursive:true});
 const old=fs.existsSync(live);
 if(old){
  for(const name of ['Saves','UserData','Profiles']){
   const from=path.join(live,name);
   if(fs.existsSync(from))fs.cpSync(from,path.join(next,name),{recursive:true,force:true});
  }
  move(live,backup);
 }
 try{move(next,live)}catch(e){if(old)move(backup,live);throw e}
 if(old)try{fs.rmSync(backup,{recursive:true,force:true})}catch(e){log.warn(e.message)}
}
handle('game:installOrUpdate', async (_, { game, checkResult }) => {
  const settings = loadSettings();
  const gameDir = getGameInstallDir(settings, game.id);
  fs.mkdirSync(settings.installDir, { recursive: true });

  const sendProgress = (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('game:downloadProgress', { gameId: game.id, ...payload });
    }
  };

  if (checkResult.isDemo || !game.repo) {
    fs.mkdirSync(gameDir, { recursive: true });
    for (let pct = 4; pct <= 100; pct += 8) {
      sendProgress({ stage: pct < 92 ? 'downloading' : 'extracting', percent: Math.min(100, pct) });
      await new Promise((r) => setTimeout(r, 75));
    }
    const meta = {
      id: game.id,
      version: checkResult.remoteVersion || game.fallbackVersion || '1.0.0',
      installedAt: new Date().toISOString(),
      isDemoInstall: true
    };
    fs.writeFileSync(path.join(gameDir, 'installed.json'), JSON.stringify(meta, null, 2), 'utf-8');
    return { ok: true, meta };
  }

  if (checkResult.error) {
    throw new Error(checkResult.error);
  }
  if (!checkResult.downloadUrl) {
    throw new Error('Could not resolve a download archive from GitHub. Click SYNC or verify the repository link in Settings.');
  }

  const parsed = parseGitHubRepo(game.repo, game.branch, game.subpath);
  const targetSubpath = checkResult.resolvedSubpath !== undefined ? checkResult.resolvedSubpath : parsed.subpath;

  const stamp = Date.now();
  const tempZip = path.join(settings.installDir, `_dl_${game.id}_${stamp}.zip`);
  const stagingDir=path.join(settings.installDir,'_staging',game.id+'-'+stamp);
  if(running.has(game.id)||installs.has(game.id))throw Error('Already installing');
  const controller=new AbortController();
  installs.set(game.id,controller);

  try {
    sendProgress({ stage: 'downloading', percent: 2 });

    await downloadFile(
      checkResult.downloadUrl,
      tempZip,
      settings.githubToken,
      percent=>sendProgress({stage:"downloading",percent}),
      Boolean(checkResult.isApiAsset),controller.signal
    );

    sendProgress({ stage: 'extracting', percent: 98 });
    fs.mkdirSync(stagingDir, { recursive: true });
    await extractArchive(tempZip, stagingDir);

    controller.signal.throwIfAborted();
    const unwrappedRoot = getUnwrappedRoot(stagingDir);
    let sourceDir = unwrappedRoot;

    if (targetSubpath) {
      const resolvedSub = resolveSubpathCaseInsensitive(unwrappedRoot, targetSubpath) || resolveSubpathCaseInsensitive(stagingDir,targetSubpath);
      if (!resolvedSub) {
        const availableFolders = fs.existsSync(unwrappedRoot)
          ? fs.readdirSync(unwrappedRoot, { withFileTypes: true })
              .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
              .map((e) => e.name)
          : [];
        throw new Error(
          `Subfolder "${targetSubpath}" was not found inside ${parsed.repoSlug}.` +
          (availableFolders.length ? ` Available folders: ${availableFolders.join(', ')}` : '')
        );
      }
      sourceDir = resolvedSub;
    }

    if(needsNodeWebBuild(sourceDir)){
      sendProgress({stage:'building',percent:99});
      await runShellCommand('npm install --no-audit --no-fund && npm run build',sourceDir);
    }
    controller.signal.throwIfAborted();
    const meta = {
      id: game.id,
      repo: parsed.repoSlug,
      subpath: targetSubpath || '',
      entryHint: parsed.entryHint || '',
      version: checkResult.remoteVersion,
      installedAt: new Date().toISOString(),
      isDemoInstall: false
    };
    fs.writeFileSync(path.join(sourceDir,'installed.json'),JSON.stringify(meta));
    swap(sourceDir,gameDir,path.join(settings.installDir,'_backup',game.id+'-'+stamp));
    sendProgress({stage:'complete',percent:100});
    return {ok:true,meta};
  } finally {
    installs.delete(game.id);
    fs.rmSync(tempZip, { force: true });
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
});

async function launchHtmlGameWindow(game, htmlFilePath, gameDir) {
  // Determine appropriate static server root (e.g. gameDir/dist if dist/index.html, otherwise gameDir)
  const distDir = path.join(gameDir, 'dist');
  const buildDir = path.join(gameDir, 'build');
  let serveRoot = gameDir;
  if (htmlFilePath.startsWith(distDir)) serveRoot = distDir;
  else if (htmlFilePath.startsWith(buildDir)) serveRoot = buildDir;

  const { baseUrl } = await startLocalWebServer(serveRoot);
  const relHtml = path.relative(serveRoot, htmlFilePath).replace(/\\/g, '/');
  const targetUrl = `${baseUrl}/${relHtml.split('/').map(encodeURIComponent).join('/')}`;

  const gameWin = new BrowserWindow({
    width: 1366,
    height: 820,
    backgroundColor: '#050608',
    title: game.title,
    autoHideMenuBar: true
  });
  track(game,gameWin,true);
  gameWin.loadURL(targetUrl);
  return { ok: true, mode: 'local-web', url: targetUrl, path: htmlFilePath };
}

const running=new Map();
let tray;
async function track(game,target,windowMode=false){
 const restore=()=>{if(!mainWindow.isDestroyed())mainWindow.show()};
 const notify=active=>{if(!mainWindow.isDestroyed())mainWindow.webContents.send('running',game.id,active)};
 running.set(game.id,target);
 const done=()=>{running.delete(game.id);notify(false);restore()};
 target.once(windowMode?'closed':'exit',done);
 if(windowMode)target.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 else{
   target.once('error',done);
   await require('events').once(target,'spawn');
   target.unref();
 }
 notify(true);
 if(loadSettings().minimize){
   if(!tray){
     tray=new (require('electron').Tray)(process.execPath);
     tray.setToolTip('Nwah Launcher');
     tray.on('click',restore);
   }
   mainWindow.hide();
 }
}
handle('game:launch', async (_, game) => {
  if(running.has(game.id)||installs.has(game.id))throw Error('Game busy');
  const settings = loadSettings();
  const gameDir = getGameInstallDir(settings, game.id);
  const localMeta = readLocalInstallMeta(gameDir);

  // 1. Hosted Web URL
  if (game.launchType === 'web-url' && game.webUrl) {
    const webWin = new BrowserWindow({
      width: 1366,
      height: 800,
      backgroundColor: '#000000',
      title: game.title,
      autoHideMenuBar: true
    });
    if(!/^https?:$/.test(new URL(game.webUrl).protocol)){webWin.destroy();throw Error('Expected web URL')}
    track(game,webWin,true);
    webWin.loadURL(game.webUrl);
    return { ok: true, mode: 'web-url' };
  }

  // 2. Demo Mode
  if (localMeta && localMeta.isDemoInstall && (!game.repo || !game.repo.trim())) {
    return {
      ok: true,
      mode: 'demo',
      message: `${game.title} is in Demo Mode. Click the repo chip or Settings to link its GitHub repository!`
    };
  }

  if (!fs.existsSync(gameDir)) {
    throw new Error(`${game.title} is not installed yet. Click INSTALL first.`);
  }

  const parsed = parseGitHubRepo(game.repo, game.branch, game.subpath);
  const configuredEntry = (game.executable || parsed.entryHint || '').trim();

  // 3. Check explicitly configured entry file first (if it actually exists in gameDir)
  if (configuredEntry) {
    const explicitFile = findFileRecursive(gameDir, configuredEntry);
    if (explicitFile) {
      const lower = explicitFile.toLowerCase();
      if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        return await launchHtmlGameWindow(game, explicitFile, gameDir);
      }
      if (lower.endsWith('.py')) {
        const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
        const child = spawn(pyCmd, [explicitFile], {
          cwd: path.dirname(explicitFile),
          detached: true,
          stdio: 'ignore',
          shell: false
        });
        await track(game,child);
        return { ok: true, mode: 'python', path: explicitFile };
      }
      if(!lower.endsWith('.exe'))throw Error('Unsupported entry');
      const child = spawn(explicitFile, [], {
        cwd: path.dirname(explicitFile),
        detached: true,
        stdio: 'ignore'
      });
      await track(game,child);
      return { ok: true, mode: 'executable', path: explicitFile };
    }
  }

  // 4. Smart Auto-Detection (handles HTML5 web games even if Build Type was left on Desktop .exe, and vice versa!)
  const preferWebFirst = game.launchType === 'local-web';

  if (preferWebFirst) {
    const htmlEntry = findBestHtmlEntry(gameDir);
    if (htmlEntry) return await launchHtmlGameWindow(game, htmlEntry, gameDir);
  }

  const anyExe = findAnyExecutable(gameDir);
  if (anyExe) {
    const child = spawn(anyExe, [], {
      cwd: path.dirname(anyExe),
      detached: true,
      stdio: 'ignore'
    });
    await track(game,child);
    return { ok: true, mode: 'executable', path: anyExe };
  }

  const anyHtml = findBestHtmlEntry(gameDir);
  if (anyHtml) {
    return await launchHtmlGameWindow(game, anyHtml, gameDir);
  }

  const anyPy = findBestPythonEntry(gameDir, game.title);
  if (anyPy) {
    const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
    const child = spawn(pyCmd, [anyPy], {
      cwd: path.dirname(anyPy),
      detached: true,
      stdio: 'ignore',
      shell: false
    });
    await track(game,child);
    return { ok: true, mode: 'python', path: anyPy };
  }

  const topFiles = fs.readdirSync(gameDir).filter((f) => f !== 'installed.json');
  throw new Error(
    `No playable .exe, index.html, or .py entry found in ${game.title}.` +
    (topFiles.length ? ` Files downloaded: ${topFiles.slice(0, 8).join(', ')}` : ' Folder is empty.')
  );
});

handle('game:openFolder', async (_, gameId) => {
  const settings = loadSettings();
  const gameDir = getGameInstallDir(settings, gameId);
  fs.mkdirSync(gameDir, { recursive: true });
  await shell.openPath(gameDir);
});

handle('game:uninstall', async (_, gameId) => {
  const settings = loadSettings();
  const gameDir = getGameInstallDir(settings, gameId);
  if (fs.existsSync(gameDir)) {
    fs.rmSync(gameDir, { recursive: true, force: true });
  }
  return { ok: true };
});

handle('game:removeSlot', async (_, gameId) => {
  const settings = loadSettings();
  const gameDir = getGameInstallDir(settings, gameId);
  if (fs.existsSync(gameDir)) {
    fs.rmSync(gameDir, { recursive: true, force: true });
  }
  const customGames = (settings.customGames || []).filter((g) => g.id !== gameId);
  const gameOverrides = { ...(settings.gameOverrides || {}) };
  delete gameOverrides[gameId];

  // Only add to removedGameIds if it was acustom slot removal or explicit removal
  const nextSettings = saveSettings({ customGames, gameOverrides });
  return { ok: true, settings: nextSettings };
});

handle('logs',()=>shell.showItemInFolder(log.transports.file.getFile().path));
handle('export',(_,entry)=>require('electron').clipboard.writeText(JSON.stringify(entry,null,2)));
handle('preview',async(_,game)=>{
 const status=await checkGame(game);
 if(status.error||!game.repo)throw Error(status.error||'Link a repository');
 const {repoSlug,subpath,branch}=parseGitHubRepo(game.repo,game.branch,game.subpath);
 const ref=status.resolvedBranch||branch;
 const tree=await fetchJson('https://api.github.com/repos/'+repoSlug+'/git/trees/'+encodeURIComponent(ref)+'?recursive=1',loadSettings().githubToken);
 const entries=tree.tree.map(e=>e.path).filter(p=>(!subpath||p.startsWith(subpath+'/'))&&/\.(exe|py|html)$|package\.json$/i.test(p)).slice(0,30);
 return {entries,page:await artResolver(game,status,true),version:status.remoteVersion};
});
