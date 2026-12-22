function placeholder(game){
 const hue=[...game.title].reduce((n,c)=>n+c.charCodeAt(0),0)%360;
 return 'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"><defs><radialGradient id="sky"><stop stop-color="hsl(${hue},75%,52%)"/><stop offset="1" stop-color="#101127"/></radialGradient></defs><path fill="url(#sky)" d="M0 0H960V540H0Z"/><circle cx="580" cy="230" r="116" fill="#def" opacity=".65"/><path fill="#171633" d="M0 410L270 160 465 377 705 200 960 400V540H0Z"/><path fill="#080c19" d="M0 240L440 480 960 252V540H0Z"/></svg>`);
}
// Browser preview fallback if opened directly outside Electron
const running=new Set();
const api = window.launcherAPI || createBrowserFallbackAPI();

const DEFAULT_GAME_IDS = new Set(['crypt-of-shadows', 'kinetic-strike', 'nexus-tactics']);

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

function createBrowserFallbackAPI() {
  const LS_KEY = 'nwah_browser_settings';
  const loadLS = () => {
    try {
      return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    } catch (_) {
      return {};
    }
  };
  const saveLS = (partial) => {
    const next = { ...loadLS(), ...partial };
    localStorage.setItem(LS_KEY, JSON.stringify(next));
    return next;
  };

  return {
    isElectron: false,
    minimize: () => {},
    maximize: () => {},
    close: () => {},
    getSettings: async () => ({
      username: 'NWAH_01',
      installDir: 'Browser Sandbox Mode',
      manifestUrl: '',
      githubToken: '',
      gameOverrides: {},
      customGames: [],
      installedSim: {},
      ...loadLS()
    }),
    saveSettings: async (partial) => saveLS(partial),
    pickDirectory: async () => null,
    openExternal: async (url) => window.open(url, '_blank', 'noopener'),
    loadManifest: async () => {
      const settings = await api.getSettings();
      let manifest = null;
      if (settings.manifestUrl) {
        try {
          const r = await fetch(settings.manifestUrl);
          if (r.ok) manifest = await r.json();
        } catch (_) {}
      }
      if (!manifest) {
        const r = await fetch('../games-manifest.json');
        manifest = await r.json();
      }
      const overrides = settings.gameOverrides || {};
      const games = (manifest.games || []).map((g) => ({ ...g, ...(overrides[g.id] || {}) }));
      for (const c of settings.customGames || []) {
        if (!games.some((g) => g.id === c.id)) games.push({ ...c, ...(overrides[c.id] || {}) });
      }
      return { ...manifest, games, settings };
    },
    checkGame: async (game) => {
      const settings = await api.getSettings();
      const installedVer = (settings.installedSim || {})[game.id] || null;
      if (!game.repo) {
        return {
          installed: Boolean(installedVer),
          installedVersion: installedVer,
          remoteVersion: game.fallbackVersion || '1.0.0',
          updateAvailable: Boolean(installedVer && installedVer !== (game.fallbackVersion || '1.0.0')),
          sizeLabel: game.estimatedSize || '1.0 GB',
          patchNotes: game.defaultPatchNotes || '',
          isDemo: true
        };
      }
      const parsed = parseGitHubRepo(game.repo, game.branch, game.subpath);
      if (!parsed.repoSlug) {
        return {
          installed: false,
          remoteVersion: 'INVALID URL',
          updateAvailable: false,
          sizeLabel: '--',
          error: `Could not parse GitHub URL: ${game.repo}`
        };
      }
      const headers = settings.githubToken ? { Authorization: `Bearer ${settings.githubToken}` } : {};
      if (game.delivery === 'branch-zip' || parsed.subpath) {
        const q = parsed.subpath
          ? `https://api.github.com/repos/${parsed.repoSlug}/commits?sha=${encodeURIComponent(parsed.branch)}&path=${encodeURIComponent(parsed.subpath)}&per_page=1`
          : `https://api.github.com/repos/${parsed.repoSlug}/commits/${encodeURIComponent(parsed.branch)}`;
        const res = await fetch(q, { headers });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const commitObj = Array.isArray(data) ? data[0] : data;
        const sha = ((commitObj && commitObj.sha) || 'latest').slice(0, 7);
        return {
          installed: Boolean(installedVer),
          installedVersion: installedVer,
          remoteVersion: sha,
          resolvedRepoSlug: parsed.repoSlug,
          resolvedBranch: parsed.branch,
          resolvedSubpath: parsed.subpath,
          updateAvailable: Boolean(installedVer && installedVer !== sha),
          sizeLabel: parsed.subpath ? `/${parsed.subpath.toUpperCase()}` : 'BRANCH ZIP',
          patchNotes: `### Latest Commit (${sha})\n${(commitObj && commitObj.commit && commitObj.commit.message) || ''}`
        };
      }
      const res = await fetch(`https://api.github.com/repos/${parsed.repoSlug}/releases?per_page=3`, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const releases = await res.json();
      const latest = releases[0];
      const tag = (latest && latest.tag_name) || 'main';
      return {
        installed: Boolean(installedVer),
        installedVersion: installedVer,
        remoteVersion: tag,
        resolvedRepoSlug: parsed.repoSlug,
        resolvedBranch: parsed.branch,
        resolvedSubpath: parsed.subpath,
        updateAvailable: Boolean(installedVer && installedVer !== tag),
        sizeLabel: game.estimatedSize || 'ZIP',
        patchNotes: releases.map((r) => `### ${r.name || r.tag_name}\n${r.body || ''}`).join('\n\n')
      };
    },
    installOrUpdate: async (game, checkResult) => {
      if (checkResult.error) throw new Error(checkResult.error);
      const settings = await api.getSettings();
      const installedSim = { ...(settings.installedSim || {}), [game.id]: checkResult.remoteVersion };
      await api.saveSettings({ installedSim });
      return { ok: true };
    },
    launchGame: async (game) => ({
      ok: true,
      mode: 'demo',
      message: `Run inside Electron (START_LAUNCHER.bat / npm start) to launch ${game.title} locally!`
    }),
    openGameFolder: async () => {},
    uninstallGame: async (gameId) => {
      const settings = await api.getSettings();
      const installedSim = { ...(settings.installedSim || {}) };
      delete installedSim[gameId];
      await api.saveSettings({ installedSim });
      return { ok: true };
    },
    removeGameSlot: async (gameId) => {
      const settings = await api.getSettings();
      const customGames = (settings.customGames || []).filter((g) => g.id !== gameId);
      const gameOverrides = { ...(settings.gameOverrides || {}) };
      delete gameOverrides[gameId];
      await api.saveSettings({ customGames, gameOverrides });
      return { ok: true };
    },
    onDownloadProgress: () => () => {}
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
  heroBg.style.backgroundImage = [game.heroImage,game.coverImage,placeholder(game)].filter(Boolean).map(x=>"url("+JSON.stringify(x)+")").join(",");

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
    repoChipText.textContent = 'Demo Mode • Link GitHub Repo';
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
      ? 'CHECK GITHUB SETTINGS'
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
              : `<button class="pill-btn" id="btnDrawerLinkRepo">LINK GITHUB REPOSITORY</button>`
          }
        </div>
      `;
      drawerInner.querySelectorAll('[data-ext]').forEach((b) => {
        b.addEventListener('click', () => api.openExternal(b.dataset.ext));
      });
      const linkBtn = document.getElementById('btnDrawerLinkRepo');
      if (linkBtn) linkBtn.addEventListener('click', () => openSettingsModal('games'));
    }
  }

  // Primary Action Button State Machine
  const btnAction = document.getElementById('btnPrimaryAction');
  const btnLabel = document.getElementById('btnActionLabel');
  const fillBar = document.getElementById('downloadFillBar');
  const subStatus = document.getElementById('actionSubStatus');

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
      btnLabel.textContent = 'FIX REPO';
      subStatus.textContent = 'GITHUB 404 OR PRIVATE REPO • CLICK TO CONFIGURE';
    } else if (st.updateAvailable) {
      btnAction.dataset.state = 'update';
      btnLabel.textContent = 'UPDATE';
      subStatus.textContent = `NEW COMMIT READY • ${st.installedVersion} → ${st.remoteVersion}`;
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
        Object.assign(g,state.gameStatus[g.id].page);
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
  if (!game) return;
  const st = state.gameStatus[game.id] || {};

  if (st.error && !st.installed) {
    openSettingsModal('games');
    showToast(st.error, true);
    return;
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

function populateEditGameSelect(targetId) {
  const sel = document.getElementById('selectEditGame');
  sel.innerHTML = '';
  for (const g of state.games) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = `${g.title} (${formatGameRepoDisplay(g)})`;
    sel.appendChild(opt);
  }
  sel.value = targetId || state.selectedGameId || (state.games[0] && state.games[0].id);
  fillGameFormFromSelection();
}

function fillGameFormFromSelection() {
  const id = document.getElementById('selectEditGame').value;
  const g = state.games.find((x) => x.id === id);
  if (!g) return;

  const parsed = parseGitHubRepo(g.repo, g.branch, g.subpath);

  document.getElementById('inpGameTitle').value = g.title || '';
  document.getElementById('inpGameGenre').value = g.genre || '';
  document.getElementById('inpGameRepo').value = parsed.repoSlug || g.repo || '';
  document.getElementById('inpGameSubpath').value = parsed.subpath || '';
  document.getElementById('inpGameDelivery').value =
    (g.delivery || 'branch-zip');
  document.getElementById('inpGameLaunchType').value = g.launchType || 'auto';
  document.getElementById('inpGameExe').value =
    g.launchType === 'web-url' ? (g.webUrl || '') : (g.executable || parsed.entryHint || '');
  document.getElementById('inpGameBranch').value = parsed.branch || g.branch || 'main';
  document.getElementById('inpGameCover').value = g.coverImage || '';

  const btnRemove = document.getElementById('btnRemoveSlot');
  btnRemove.classList.toggle('hidden', DEFAULT_GAME_IDS.has(g.id));
}

function autoParseRepoInputField() {
  const raw = document.getElementById('inpGameRepo').value.trim();
  if (!raw.includes('github.com/') && raw.split('/').filter(Boolean).length <= 2) return;

  const currentBranch = document.getElementById('inpGameBranch').value.trim() || 'main';
  const parsed = parseGitHubRepo(raw, currentBranch, '');
  if (!parsed.repoSlug) return;

  document.getElementById('inpGameRepo').value = parsed.repoSlug;
  if (parsed.branch) {
    document.getElementById('inpGameBranch').value = parsed.branch;
  }
  if (parsed.subpath) {
    document.getElementById('inpGameSubpath').value = parsed.subpath;

    const titleEl = document.getElementById('inpGameTitle');
    if (!titleEl.value.trim() || titleEl.value.trim() === 'NEW FRIEND GAME') {
      const folderLeaf = parsed.subpath.split('/').pop();
      titleEl.value = folderLeaf.toUpperCase();
    }
  }
  if (parsed.entryHint && !document.getElementById('inpGameExe').value.trim()) {
    document.getElementById('inpGameExe').value = parsed.entryHint;
  }
}

function openSettingsModal(defaultTab = 'games') {
  for(const id of ['minimize','isolate'])document.getElementById(id).checked=!!state.settings[id];
  document.getElementById('settingsModal').classList.remove('hidden');
  switchModalTab(defaultTab);
  populateEditGameSelect(state.selectedGameId);

  document.getElementById('inpUsername').value = state.settings.username || 'NWAH_01';
  document.getElementById('inpInstallDir').value = state.settings.installDir || '';
  document.getElementById('inpManifestUrl').value = state.settings.manifestUrl || '';
  document.getElementById('inpGithubToken').value = state.settings.githubToken || '';
}

function switchModalTab(tabName) {
  document.querySelectorAll('.modal-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.mtab === tabName);
  });
  document.getElementById('mtab-games').classList.toggle('hidden', tabName !== 'games');
  document.getElementById('mtab-general').classList.toggle('hidden', tabName !== 'general');
}

function draft() {
  // Run URL parser first in case user pasted a full github.com/.../tree/main/Slamway URL and clicked Save immediately
  autoParseRepoInputField();

  const id = document.getElementById('selectEditGame').value;
  const launchType = document.getElementById('inpGameLaunchType').value;
  const exeOrUrl = document.getElementById('inpGameExe').value.trim();
  const cover = document.getElementById('inpGameCover').value.trim();
  const rawRepo = document.getElementById('inpGameRepo').value.trim();
  const rawBranch = document.getElementById('inpGameBranch').value.trim() || 'main';
  const rawSubpath = document.getElementById('inpGameSubpath').value.trim();

  const parsed = parseGitHubRepo(rawRepo, rawBranch, rawSubpath);

  const patch = {
    title: document.getElementById('inpGameTitle').value.trim().toUpperCase() || 'UNTITLED GAME',
    genre: document.getElementById('inpGameGenre').value.trim().toUpperCase() || 'INDIE GAME',
    repo: parsed.repoSlug || rawRepo,
    subpath: parsed.subpath || '',
    delivery: document.getElementById('inpGameDelivery').value,
    launchType,
    executable: launchType === 'web-url' ? '' : exeOrUrl,
    webUrl: launchType === 'web-url' ? exeOrUrl : '',
    branch: parsed.branch || rawBranch
  };
  if (cover) {
    patch.coverImage = cover;
    patch.heroImage = cover;
  }
  return {id,...patch};
}
async function saveCurrentGameConfig(){
  const {id,...patch}=draft();

  const overrides = { ...(state.settings.gameOverrides || {}), [id]: patch };
  state.settings = await api.saveSettings({ gameOverrides: overrides });

  const loaded = await api.loadManifest();
  state.games = loaded.games;
  state.selectedGameId = id;
  await refreshAllGames(false);

  const st = state.gameStatus[id];
  document.getElementById('settingsModal').classList.add('hidden');

  if (st && st.error) {
    state.activeTab = 'patchnotes';
    renderHero();
    showToast(st.error, true);
  } else {
    showToast(`Synced ${patch.title} (${st ? st.remoteVersion : 'Ready'})!`);
  }
}

async function addNewFriendGame() {
  const newId = `game-${Date.now()}`;
  const newGame = {
    id: newId,
    title: 'NEW FRIEND GAME',
    genre: 'INDIE PROJECT',
    heroSubtitle: 'NEW COLLECTIVE ENTRY • GITHUB SYNCED',
    seasonLabel: 'COLLECTIVE BUILD',
    promoBadge: 'GITHUB AUTO-SYNC ENABLED',
    repo: '',
    subpath: '',
    branch: 'main',
    delivery: 'branch-zip',
    launchType: 'auto',
    executable: '',
    estimatedSize: 'BRANCH ZIP',
    fallbackVersion: '0.1.0',
    coverImage: '',
    heroImage: '',
    defaultPatchNotes: '### Initial Slot\n- Paste your friend\'s GitHub URL in Settings to sync.'
  };
  const customGames = [...(state.settings.customGames || []), newGame];
  state.settings = await api.saveSettings({ customGames });
  const loaded = await api.loadManifest();
  state.games = loaded.games;
  populateEditGameSelect(newId);
  document.getElementById('inpGameRepo').focus();
  showToast('New slot created — paste the GitHub URL and click Save & Sync!');
}

// ---------------- INITIALIZATION ----------------

async function init() {
  document.getElementById('winMin').addEventListener('click', () => api.minimize());
  document.getElementById('winMax').addEventListener('click', () => api.maximize());
  document.getElementById('winClose').addEventListener('click', () => api.close());

  document.getElementById('btnSyncAll').addEventListener('click', () => refreshAllGames(true));
  document.getElementById('btnOpenSettings').addEventListener('click', () => openSettingsModal('games'));
  document.getElementById('profileBadge').addEventListener('click', () => openSettingsModal('general'));
  document.getElementById('btnRepoChip').addEventListener('click', () => openSettingsModal('games'));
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
  document.querySelectorAll('.modal-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchModalTab(btn.dataset.mtab));
  });
  document.getElementById('selectEditGame').addEventListener('change', fillGameFormFromSelection);
  document.getElementById('inpGameRepo').addEventListener('change', autoParseRepoInputField);
  document.getElementById('inpGameRepo').addEventListener('paste', () => {
    setTimeout(autoParseRepoInputField, 20);
  });
  document.getElementById('btnSaveGameConfig').addEventListener('click', saveCurrentGameConfig);
  document.getElementById('btnAddNewGame').addEventListener('click', addNewFriendGame);

  document.getElementById('btnUninstallGame').addEventListener('click', async () => {
    const id = document.getElementById('selectEditGame').value;
    await api.uninstallGame(id);
    await refreshAllGames(false);
    showToast('Local game files uninstalled.');
  });

  document.getElementById('btnRemoveSlot').addEventListener('click', async () => {
    const id = document.getElementById('selectEditGame').value;
    if (DEFAULT_GAME_IDS.has(id)) return;
    await api.removeGameSlot(id);
    const loaded = await api.loadManifest();
    state.games = loaded.games;
    state.settings = loaded.settings;
    state.selectedGameId = state.games[0] ? state.games[0].id : null;
    await refreshAllGames(false);
    populateEditGameSelect(state.selectedGameId);
    showToast('Removed custom game slot.');
  });

  document.getElementById('btnBrowseDir').addEventListener('click', async () => {
    const picked = await api.pickDirectory();
    if (picked) document.getElementById('inpInstallDir').value = picked;
  });

  document.getElementById('btnSaveGeneral').addEventListener('click', async () => {
    state.settings = await api.saveSettings({
      minimize:document.getElementById('minimize').checked,isolate:document.getElementById('isolate').checked,
      username: document.getElementById('inpUsername').value.trim().toUpperCase() || 'NWAH_01',
      installDir: document.getElementById('inpInstallDir').value.trim(),
      manifestUrl: document.getElementById('inpManifestUrl').value.trim(),
      githubToken: document.getElementById('inpGithubToken').value.trim()
    });
    const loaded = await api.loadManifest();
    state.manifest = loaded;
    state.games = loaded.games;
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

  const loaded = await api.loadManifest();
  state.manifest = loaded;
  state.games = loaded.games || [];
  state.settings = loaded.settings || {};
  state.selectedGameId = state.games[0] ? state.games[0].id : null;

  renderTopbar();
  renderSidebarCards();
  renderHero();
  await refreshAllGames(false);
}

window.addEventListener('DOMContentLoaded', init);

document.addEventListener('error',e=>{
 if(e.target.matches?.('.game-card-img')&&!e.target.src.startsWith('data:')) e.target.src=placeholder({title:e.target.alt});
},true);

api.running?.((id,on)=>{if(on)running.add(id);else running.delete(id);renderHero();renderSidebarCards()});

const byId=id=>document.getElementById(id);
byId('logs').onclick=()=>api.logs();
byId('copy').onclick=async()=>{await api.copy(draft());showToast('Manifest entry copied')};
byId('preview').onclick=async()=>{
 const result=byId('result');
 result.textContent='Checking GitHub…';
 try{
  const {entries,page,version}=await api.preview(draft());
  result.textContent=[page.title,version,...entries].filter(Boolean).join(' • ');
  for(const src of [page.coverImage,page.heroImage])if(src){
    const img=new Image();img.width=135;img.src=src;result.append(img);
  }
 }catch(e){result.textContent=e.message}
};

api.upgrade?.(value=>{
 const btn=byId('upgrade');
 btn.classList.remove('hidden');
 btn.disabled=value!=='ready';
 btn.textContent=btn.disabled?'UPDATING '+value+'%':'UPDATE READY • RESTART';
 btn.onclick=()=>api.restart();
});
