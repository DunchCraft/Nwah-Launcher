function placeholder(game){
 const hue=[...game.title].reduce((n,c)=>n+c.charCodeAt(0),0)%360;
 return 'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"><defs><radialGradient id="sky"><stop stop-color="hsl(${hue},75%,52%)"/><stop offset="1" stop-color="#101127"/></radialGradient></defs><path fill="url(#sky)" d="M0 0H960V540H0Z"/><circle cx="580" cy="230" r="116" fill="#def" opacity=".65"/><path fill="#171633" d="M0 410L270 160 465 377 705 200 960 400V540H0Z"/><path fill="#080c19" d="M0 240L440 480 960 252V540H0Z"/></svg>`);
}
const originals=new WeakMap();
function applyPage(game, page) {
  const original=originals.get(game);
  if(!original)return;
  for(const key of Object.keys(game))if(!(key in original))delete game[key];
  Object.assign(game,original,page);
  if(page?.coverImage && !page.heroImage)game.heroImage=page.coverImage;
}
const running=new Set();
const api=window.launcherAPI;

const state = {
  manifest: null,
  games: [],
  settings: {},
  selectedGameId: null,
  activeTab: 'overview',
  gameStatus: {}, // gameId -> checkResult
  downloading: {} // gameId -> { stage, percent }
};

function parseGitHubRepo(rawRepo, fallbackBranch = 'main', explicitSubpath = '') {
  const cleanBranch = (fallbackBranch || 'main').trim() || 'main';
  const cleanExplicitSub = String(explicitSubpath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');

  if (!rawRepo || !String(rawRepo).trim()) {
    return { repoSlug: '', branch: cleanBranch, subpath: cleanExplicitSub, entryHint: '' };
  }

  const cleaned = String(rawRepo)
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

// ---------------- UI RENDERING ----------------

function showToast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('toast-error', Boolean(isError));
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), isError ? 6000 : 3600);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderSimpleMarkdown(md) {
  const lines = String(md || '').split('\n');
  let html = '';
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        html += '</ul>';
        inList = false;
      }
      continue;
    }
    if (line === '---') {
      if (inList) { html += '</ul>'; inList = false; }
      html += '<hr style="border:none;border-top:1px solid rgba(255,255,255,0.09);margin:10px 0;"/>';
      continue;
    }
    if (line.startsWith('### ') || line.startsWith('## ') || line.startsWith('# ')) {
      if (inList) { html += '</ul>'; inList = false; }
      const clean = escapeHtml(line.replace(/^#+\s*/, ''));
      html += `<h4>${clean}</h4>`;
      continue;
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      const item = escapeHtml(line.slice(2))
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`(.+?)`/g, '<code>$1</code>');
      html += `<li>${item}</li>`;
      continue;
    }
    if (inList) { html += '</ul>'; inList = false; }
    const formatted = escapeHtml(line)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`(.+?)`/g, '<code>$1</code>');
    html += `<p style="margin-bottom:6px;">${formatted}</p>`;
  }
  if (inList) html += '</ul>';
  return html || '<p>No patch notes available.</p>';
}

function getSelectedGame() {
  return state.games.find((g) => g.id === state.selectedGameId) || state.games[0];
}

function formatGameRepoDisplay(game) {
  if (!game.repo || !game.repo.trim()) return 'Demo Mode';
  const p = parseGitHubRepo(game.repo, game.branch, game.subpath);
  if (!p.repoSlug) return game.repo.trim();
  return p.subpath ? `${p.repoSlug} • /${p.subpath}` : p.repoSlug;
}

function renderTopbar() {
  if (state.manifest) {
    document.getElementById('collectiveName').textContent = state.manifest.collectiveName || 'NWAH LAUNCHER';
    document.getElementById('collectiveTagline').textContent = state.manifest.collectiveTagline || 'GAMES • COMMUNITY • DEV';
  }
  const handle = (state.settings.username || 'NWAH_01').toUpperCase();
  document.getElementById('usernameLabel').textContent = handle;
  document.getElementById('avatarInitial').textContent = handle.charAt(0) || 'A';
}

function renderSidebarCards() {
  const list = document.getElementById('gameCardList');
  list.innerHTML = '';

  for (const game of state.games) {
    const isActive = game.id === state.selectedGameId;
    const st = state.gameStatus[game.id];

    const outer = document.createElement('div');
    outer.className = `game-card-outer${isActive ? ' active' : ''}`;
    outer.addEventListener('click', () => {
      state.selectedGameId = game.id;
      renderSidebarCards();
      renderHero();
    });

    let badgeHtml = '';
    if(running.has(game.id))badgeHtml='<span class="card-badge badge-installed">RUNNING</span>';
    else if (st && st.error) {
      badgeHtml = `<span class="card-badge badge-error">CHECK REPO</span>`;
    } else if (st && st.updateAvailable) {
      badgeHtml = `<span class="card-badge badge-update">UPDATE</span>`;
    } else if (st && st.installed) {
      badgeHtml = `<span class="card-badge badge-installed">READY</span>`;
    }

    outer.innerHTML = `
      <div class="game-card-inner">
        ${badgeHtml}
        <img class="game-card-img" src="${escapeHtml(game.coverImage || placeholder(game))}" alt="${escapeHtml(game.title)}" />
        <div class="game-card-vignette"></div>
        <div class="game-card-labels">
          <div class="game-card-title">${escapeHtml(game.title)}</div>
          <div class="game-card-genre">${escapeHtml(game.genre)}</div>
        </div>
      </div>
    `;
    list.appendChild(outer);
  }
}

function renderHero() {
  const game = getSelectedGame();
  if (!game) return;

  const st = state.gameStatus[game.id] || {
    installed: false,
    remoteVersion: game.fallbackVersion || '1.0.0',
    sizeLabel: game.estimatedSize || '--',
    patchNotes: game.defaultPatchNotes || ''
  };
  const dl = state.downloading[game.id];
  const parsed = parseGitHubRepo(game.repo, game.branch, game.subpath);

  // Hero Background Image
  const heroBg = document.getElementById('heroBg');
  heroBg.style.backgroundImage = [...new Set([game.heroImage,game.coverImage,placeholder(game)])].filter(x=>typeof x==='string' && x.trim()).map(x=>"url("+JSON.stringify(x)+")").join(",");

  // Top-right GitHub Repo chip & Local Files button
  const repoDot = document.getElementById('repoStatusDot');
  const repoChipText = document.getElementById('repoChipText');
  repoDot.classList.remove('connected', 'error');

  if (game.repo && game.repo.trim()) {
    if (st.error) {
      repoDot.classList.add('error');
      repoChipText.textContent = `Sync Error • ${formatGameRepoDisplay(game)}`;
    } else {
      repoDot.classList.add('connected');
      repoChipText.textContent = formatGameRepoDisplay(game);
    }
  } else {
    repoChipText.textContent = 'Offline';
  }

  const btnFolder = document.getElementById('btnOpenFolder');
  if (st.installed && api.isElectron) {
    btnFolder.classList.remove('hidden');
  } else {
    btnFolder.classList.add('hidden');
  }

  // Title & Metadata Row
  document.getElementById('heroTitle').textContent = game.title;
  document.getElementById('heroSubtitle').textContent =
    game.heroSubtitle || `${game.genre} • NWAH COLLECTIVE SELECTION`;

  const displayVersion = st.installed ? st.installedVersion : st.remoteVersion;
  const completionText = dl
    ? `${dl.percent}% ${dl.stage.toUpperCase()}`
    : st.error
      ? 'SYNC FAILED'
      : st.updateAvailable
        ? `UPDATE ${st.remoteVersion} AVAILABLE`
        : st.installed
          ? '100% COMPLETE'
          : 'NOT INSTALLED';

  const metaParts = [
    `VERSION ${displayVersion || '1.0.0'}`,
    parsed.subpath ? `FOLDER /${parsed.subpath}` : (game.seasonLabel || (game.repo ? 'GITHUB SYNCED' : 'COLLECTIVE BUILD')),
    st.sizeLabel || game.estimatedSize || 'BRANCH ZIP',
    completionText
  ];
  document.getElementById('heroMetaLine').textContent = metaParts.join('  •  ');
  document.getElementById('promoPill').textContent =
    game.promoBadge || 'NWAH LAUNCHER • GITHUB AUTO-UPDATER READY';

  // Sub-navigation Tabs & Drawer
  document.querySelectorAll('.subnav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
  });

  const drawer = document.getElementById('tabDrawer');
  const drawerInner = document.getElementById('tabDrawerContent');

  if (state.activeTab === 'overview') {
    drawer.classList.add('hidden');
  } else {
    drawer.classList.remove('hidden');
    if (state.activeTab === 'patchnotes') {
      drawerInner.innerHTML = renderSimpleMarkdown(st.patchNotes || game.defaultPatchNotes);
    } else if (state.activeTab === 'achievements') {
      const list = game.achievements || [];
      if (!list.length) {
        drawerInner.innerHTML = `<p>No achievements registered for ${escapeHtml(game.title)} yet.</p>`;
      } else {
        drawerInner.innerHTML = `<div class="ach-grid">${list
          .map(
            (a) => `
            <div class="ach-item ${a.unlocked ? 'unlocked' : ''}">
              <div class="ach-title">${a.unlocked ? '&#10022; ' : ''}${escapeHtml(a.title)}</div>
              <div class="ach-desc">${escapeHtml(a.desc)}</div>
            </div>`
          )
          .join('')}</div>`;
      }
    } else if (state.activeTab === 'community') {
      const baseRepoUrl = parsed.repoSlug ? `https://github.com/${parsed.repoSlug}` : '';
      const folderUrl = baseRepoUrl && parsed.subpath
        ? `${baseRepoUrl}/tree/${encodeURIComponent(st.resolvedBranch || parsed.branch)}/${parsed.subpath}`
        : baseRepoUrl;

      drawerInner.innerHTML = `
        <h4>${escapeHtml(game.title)} &mdash; Developer &amp; Repository</h4>
        <p>${escapeHtml(game.overview || 'Built by the Nwah Launcher.')}</p>
        <div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;">
          ${
            baseRepoUrl
              ? `<button class="pill-btn" data-ext="${escapeHtml(folderUrl)}">OPEN GITHUB ${parsed.subpath ? 'SUBFOLDER' : 'REPO'}</button>
                 <button class="pill-btn" data-ext="${escapeHtml(baseRepoUrl + '/issues')}">REPORT ISSUE / FEEDBACK</button>
                 <button class="pill-btn" data-ext="${escapeHtml(baseRepoUrl + '/commits')}">VIEW COMMITS</button>`
              : ``
          }
        </div>
      `;
      drawerInner.querySelectorAll('[data-ext]').forEach((b) => {
        b.addEventListener('click', () => api.openExternal(b.dataset.ext));
      });
    }
  }

  // Primary Action Button State Machine
  const btnAction = document.getElementById('btnPrimaryAction');
  const btnLabel = document.getElementById('btnActionLabel');
  const fillBar = document.getElementById('downloadFillBar');
  const subStatus = document.getElementById('actionSubStatus');

  if(!state.gameStatus[game.id] && !dl){
    btnAction.disabled=true;
    btnLabel.textContent='CHECKING';
    subStatus.textContent='CHECKING FOR UPDATES';
    return;
  }
  if(running.has(game.id)){
    btnAction.disabled=true;btnLabel.textContent='RUNNING';subStatus.textContent='GAME IN SESSION';return;
  }
  if (dl) {
    btnAction.disabled = false; btnAction.title="Click to cancel";
    fillBar.style.width = `${dl.percent}%`;
    if (dl.stage === 'building') {
      btnLabel.textContent = 'BUILDING...';
      subStatus.textContent = 'COMPILING WEB BUNDLE (NPM BUILD)...';
    } else if (dl.stage === 'extracting') {
      btnLabel.textContent = 'EXTRACTING...';
      subStatus.textContent = parsed.subpath
        ? `EXTRACTING /${parsed.subpath.toUpperCase()}...`
        : 'UNPACKING BUILD ARCHIVE...';
    } else {
      btnLabel.textContent = `${dl.percent}%`;
      subStatus.textContent = `DOWNLOADING FROM GITHUB • ${dl.percent}%`;
    }
  } else {
    btnAction.disabled = false;
    fillBar.style.width = '0%';

    if (st.error && !st.installed) {
      btnAction.dataset.state = 'error';
      btnLabel.textContent = 'RETRY';
      subStatus.textContent = 'GITHUB UNAVAILABLE • RETRY SYNC';
    } else if (st.updateAvailable) {
      btnAction.dataset.state = 'update';
      btnLabel.textContent = 'UPDATE';
      subStatus.textContent = `UPDATE READY • ${st.installedVersion} → ${st.remoteVersion}`;
    } else if (st.installed) {
      btnAction.dataset.state = 'launch';
      btnLabel.textContent = 'LAUNCH';
      subStatus.textContent = `READY TO PLAY • VERSION ${st.installedVersion || st.remoteVersion}`;
    } else {
      btnAction.dataset.state = 'install';
      btnLabel.textContent = 'INSTALL';
      subStatus.textContent = `LATEST BUILD • VERSION ${st.remoteVersion || '1.0.0'}`;
    }
  }
}

// ---------------- ACTIONS & SYNC ----------------

async function refreshAllGames(showFeedback = false) {
  await Promise.all(
    state.games.map(async (g) => {
      try {
        state.gameStatus[g.id] = await api.checkGame(g);
        applyPage(g,state.gameStatus[g.id].page);
      } catch (err) {
        state.gameStatus[g.id] = {
          installed: false,
          remoteVersion: 'OFFLINE',
          sizeLabel: g.estimatedSize || '--',
          error: err.message,
          patchNotes: `Could not query GitHub: ${err.message}`
        };
      }
    })
  );
  renderSidebarCards();
  renderHero();
  if (showFeedback) {
    const selected = getSelectedGame();
    const st = selected && state.gameStatus[selected.id];
    if (st && st.error) {
      showToast(st.error, true);
    } else {
      showToast('Synced all game repositories with GitHub.');
    }
  }
}

async function handlePrimaryAction() {
  if(state.downloading[state.selectedGameId])return api.cancel(state.selectedGameId);
  const game = getSelectedGame();
  if (!game || !state.gameStatus[game.id]) return;
  const st = state.gameStatus[game.id];

  if (st.error && !st.installed) {
    return syncRoster();
  }

  if (!st.installed || st.updateAvailable) {
    try {
      state.downloading[game.id] = { stage: 'downloading', percent: 2 };
      renderHero();
      await api.installOrUpdate(game, st);
      delete state.downloading[game.id];
      state.gameStatus[game.id] = await api.checkGame(game);
      renderSidebarCards();
      renderHero();
      showToast(`${game.title} installed (${state.gameStatus[game.id].installedVersion})!`);
    } catch (err) {
      delete state.downloading[game.id];
      renderHero();
      showToast(`Install failed: ${err.message}`, true);
    }
    return;
  }

  try {
    const res = await api.launchGame(game);
    if (res && res.message) {
      showToast(res.message);
    } else {
      showToast(`Launching ${game.title}...`);
    }
  } catch (err) {
    showToast(`Launch error: ${err.message}`, true);
  }
}

// ---------------- SETTINGS MODAL ----------------

function openSettingsModal() {
  for(const id of ['minimize','isolate'])document.getElementById(id).checked=!!state.settings[id];
  document.getElementById('settingsModal').classList.remove('hidden');
  const game=getSelectedGame();
  byId('btnUninstallGame').textContent='UNINSTALL '+game.title.toUpperCase();
  byId('btnUninstallGame').disabled=!state.gameStatus[game.id]?.installed||running.has(game.id)||!!state.downloading[game.id];
  document.getElementById('inpUsername').value = state.settings.username || 'NWAH_01';
  document.getElementById('inpInstallDir').value = state.settings.installDir || '';
  document.getElementById('inpGithubToken').value = state.settings.githubToken || '';
}

// ---------------- INITIALIZATION ----------------

async function init() {
  document.getElementById('winMin').addEventListener('click', () => api.minimize());
  document.getElementById('winMax').addEventListener('click', () => api.maximize());
  document.getElementById('winClose').addEventListener('click', () => api.close());

  document.getElementById('btnSyncAll').addEventListener('click', () => syncRoster());
  document.getElementById('btnOpenSettings').addEventListener('click', openSettingsModal);
  document.getElementById('profileBadge').addEventListener('click', openSettingsModal);
  document.getElementById('btnRepoChip').addEventListener('click', () => api.openExternal('https://github.com/'+getSelectedGame().repo));
  document.getElementById('btnOpenFolder').addEventListener('click', () => {
    const g = getSelectedGame();
    if (g) api.openGameFolder(g.id);
  });
  document.getElementById('btnPrimaryAction').addEventListener('click', handlePrimaryAction);

  document.querySelectorAll('.subnav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderHero();
    });
  });

  document.getElementById('btnCloseModal').addEventListener('click', () => {
    document.getElementById('settingsModal').classList.add('hidden');
  });
  byId('btnUninstallGame').onclick=async()=>{
    const game=getSelectedGame();
    if(!confirm('Uninstall '+game.title+' and delete all local files, including saves?'))return;
    try{
      await api.uninstallGame(game.id);
      byId('settingsModal').classList.add('hidden');
      await refreshAllGames();
      showToast('Local game files uninstalled.');
    }catch(error){showToast(error.message,true)}
  };

  document.getElementById('btnBrowseDir').addEventListener('click', async () => {
    const picked = await api.pickDirectory();
    if (picked) document.getElementById('inpInstallDir').value = picked;
  });

  document.getElementById('btnSaveGeneral').addEventListener('click', async () => {
    state.settings = await api.saveSettings({
      minimize:document.getElementById('minimize').checked,isolate:document.getElementById('isolate').checked,
      username: document.getElementById('inpUsername').value.trim().toUpperCase() || 'NWAH_01',
      installDir: document.getElementById('inpInstallDir').value.trim(),
      githubToken: document.getElementById('inpGithubToken').value.trim()
    });
    renderTopbar();
    await refreshAllGames(false);
    document.getElementById('settingsModal').classList.add('hidden');
    showToast('Launcher settings saved.');
  });

  api.onDownloadProgress((data) => {
    state.downloading[data.gameId] = {
      stage: data.stage || 'downloading',
      percent: data.percent || 0
    };
    if (data.gameId === state.selectedGameId) {
      renderHero();
    }
  });

  await syncRoster(false);
}

async function syncRoster(feedback=true){
  const button=byId('btnSyncAll');
  if(button.disabled)return;
  button.disabled=true;
  try{
    const loaded=await api.loadManifest();
    state.manifest=loaded;
    state.settings=loaded.settings;
    state.games=loaded.games.map(({cachedPage,...original})=>{
      const game={...original};
      originals.set(game,original);
      applyPage(game,cachedPage);
      return game;
    });
    state.gameStatus=Object.create(null);
    state.selectedGameId=getSelectedGame().id;
    renderTopbar();
    renderSidebarCards();
    renderHero();
    await refreshAllGames(feedback&&!loaded.offline);
    if(loaded.offline)showToast('Using the saved library. Sync to try again.',true);
  }catch(error){showToast(error.message,true)}
  finally{button.disabled=false}
}

window.addEventListener('DOMContentLoaded', init);

document.addEventListener('error',e=>{
 if(e.target.matches?.('.game-card-img')&&!e.target.dataset.fallback) {e.target.dataset.fallback='true';e.target.src=placeholder({title:e.target.alt});}
},true);

api.running?.((id,on)=>{if(on)running.add(id);else running.delete(id);renderHero();renderSidebarCards()});

const byId=id=>document.getElementById(id);
byId('logs').onclick=()=>api.logs();
api.upgrade?.(value=>{
 const btn=byId('upgrade');
 btn.classList.remove('hidden');
 btn.disabled=value!=='ready';
 btn.textContent=btn.disabled?'UPDATING '+value+'%':'UPDATE READY • RESTART';
 btn.onclick=()=>api.restart();
});
