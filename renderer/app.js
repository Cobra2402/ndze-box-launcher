const state = {
  settings: null,
  sys: null,
  javaInfo: null,
  user: null,
  accounts: [],
  playerStats: null,
  screenshots: [],
  wallpapers: {},
  customAvatarUrl: '',
  supportedVersions: [],
  curatedMods: [],
  uuid: '',
  appVersion: '3.0.0',
  pcDiag: null,
  discordInfo: null,
  authProvider: 'microsoft',
  authMode: 'login',
  pendingUpdate: null,
  isLaunching: false,
  gameRunning: false,
  logs: []
};

const $ = (id) => document.getElementById(id);

const FALLBACK_AVATAR = '../assets/icon.png';

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2500);
}

async function safeCopy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    showToast(okMsg);
  } catch {
    showToast('Не удалось скопировать в буфер');
  }
}

function appendLog(line) {
  if (!line) return;
  const box = $('consoleOutput');
  for (const l of String(line).split(/\r?\n/)) {
    if (!l.trim()) continue;
    state.logs.push(l);
    if (state.logs.length > 400) {
      state.logs.shift();
      if (box.firstChild) box.removeChild(box.firstChild);
    }
    const div = document.createElement('div');
    div.className = 'log-line';
    if (/ERROR|Exception|Fatal/i.test(l)) div.classList.add('err');
    else if (/WARN/i.test(l)) div.classList.add('warn');
    else if (/\[Launcher\]|\[Updater\]|\[Auth\]|успеш/i.test(l)) div.classList.add('ok');
    div.textContent = l;
    box.appendChild(div);
  }
  box.scrollTop = box.scrollHeight;
}

// ==================== CUSTOMIZATION ENGINE ====================
function applyAllCustomizations() {
  const s = state.settings;
  const root = document.documentElement;
  root.setAttribute('data-theme', s.accentTheme || 'cyber-gold');
  root.setAttribute('data-bg', s.wallpaperId === 'none' && s.bgStyle === 'wallpaper' ? 'clean' : (s.bgStyle || 'wallpaper'));
  root.setAttribute('data-glow', s.neonGlow ? 'on' : 'off');
  root.setAttribute('data-radius', s.borderRadius || 'md');
  root.setAttribute('data-font', s.fontStyle || 'sans');
  root.setAttribute('data-density', s.uiDensity || 'normal');
  root.setAttribute('data-sidebar', s.sidebarPosition || 'left');
  root.setAttribute('data-playbtn', s.playBtnStyle || 'solid');
  root.setAttribute('data-potato', s.potatoMode ? 'on' : 'off');

  // Wallpaper image & dim level
  const wpId = s.wallpaperId || 'cyber-anime';
  const wpUrl = state.wallpapers[wpId] || state.wallpapers['cyber-anime'] || '';
  const layer = $('wallpaperLayer');
  if (wpId !== 'none' && wpUrl) {
    layer.style.backgroundImage = `url("${wpUrl}")`;
  } else {
    layer.style.backgroundImage = 'none';
  }
  // Always keep a crisp anime banner in Hero card even in clean mode!
  const heroArtUrl = state.wallpapers[wpId === 'none' ? 'cyber-anime' : wpId] || state.wallpapers['cyber-anime'] || '';
  const heroBanner = $('heroBanner');
  if (heroBanner && heroArtUrl) {
    heroBanner.style.backgroundImage = `url("${heroArtUrl}")`;
  }
  document.querySelectorAll('[data-home-wp]').forEach(b => b.classList.toggle('active', b.dataset.homeWp === wpId));
  const dimPct = Math.max(25, Math.min(92, Number(s.wallpaperDim) || 68));
  $('wallpaperDim').style.background = `rgba(8, 10, 16, ${(dimPct / 100).toFixed(2)})`;
  $('dimSlider').value = String(dimPct);
  $('dimValLabel').textContent = `${dimPct}%`;

  // Populate wallpaper thumbnails
  for (const id of ['cyber-anime', 'samurai-neon', 'sakura-gamer', 'custom']) {
    const thumb = $(`thumb-${id}`);
    if (thumb && state.wallpapers[id]) {
      thumb.style.backgroundImage = `url("${state.wallpapers[id]}")`;
      thumb.textContent = '';
    }
  }

  // Highlight active buttons
  document.querySelectorAll('.theme-chip').forEach(b => b.classList.toggle('active', b.dataset.themePick === s.accentTheme));
  document.querySelectorAll('.wp-card').forEach(b => b.classList.toggle('active', b.dataset.wpPick === wpId));
  document.querySelectorAll('.wp-dot').forEach(b => b.classList.toggle('active', b.dataset.authWp === wpId));
  document.querySelectorAll('[data-bg-pick]').forEach(b => b.classList.toggle('active', b.dataset.bgPick === s.bgStyle));
  document.querySelectorAll('[data-radius-pick]').forEach(b => b.classList.toggle('active', b.dataset.radiusPick === s.borderRadius));
  document.querySelectorAll('[data-font-pick]').forEach(b => b.classList.toggle('active', b.dataset.fontPick === s.fontStyle));
  document.querySelectorAll('[data-density-pick]').forEach(b => b.classList.toggle('active', b.dataset.densityPick === s.uiDensity));
  document.querySelectorAll('[data-sidebar-pick]').forEach(b => b.classList.toggle('active', b.dataset.sidebarPick === s.sidebarPosition));
  document.querySelectorAll('[data-playbtn-pick]').forEach(b => b.classList.toggle('active', b.dataset.playbtnPick === s.playBtnStyle));
  document.querySelectorAll('[data-engine-pick]').forEach(b => b.classList.toggle('active', b.dataset.enginePick === (s.renderEngine || 'vulkan')));
  $('chkNeonGlow').checked = Boolean(s.neonGlow);

  // Sync NDZE Minimal Visuals controls
  const v = s.visuals || {};
  const setChk = (id, val) => { const el = $(id); if (el) el.checked = val !== false; };
  setChk('chkVisEnabled', v.enabled);
  setChk('chkVisHotbar', v.minimalHotbar);
  setChk('chkVisLowFire', v.lowFire);
  setChk('chkVisClear', v.clearOverlay);
  setChk('chkVisCamera', v.cleanCamera);
  document.querySelectorAll('[data-cross-pick]').forEach(b => b.classList.toggle('active', b.dataset.crossPick === (v.crosshair || 'cross')));

  // Update Vulkan engine badge in titlebar
  const verObj = getSelectedVersionObj();
  const engPill = $('engineStatusPill');
  if (engPill) {
    const wantVk = (s.renderEngine || 'vulkan') === 'vulkan';
    const vkOk = verObj ? verObj.vulkan !== false : true;
    if (wantVk && vkOk) {
      engPill.textContent = 'Vulkan';
    } else if (wantVk && !vkOk) {
      engPill.textContent = 'Sodium';
    } else {
      engPill.textContent = 'OpenGL';
    }
  }
}

// ==================== AUTH SCREEN ====================
function setAuthProvider(prov) {
  state.authProvider = prov;
  document.querySelectorAll('[data-auth-prov]').forEach(b => b.classList.toggle('active', b.dataset.authProv === prov));
  const pMs = $('authPaneMs');
  const pEly = $('elyAuthForm');
  const pLoc = $('authPaneLocal');
  if (pMs) pMs.classList.toggle('hidden', prov !== 'microsoft');
  if (pEly) pEly.classList.toggle('hidden', prov !== 'elyby');
  if (pLoc) pLoc.classList.toggle('hidden', prov !== 'local');
  const errEl = $('authError');
  if (errEl) errEl.classList.add('hidden');
}

function setAuthMode(mode) {
  state.authMode = mode;
  $('authTabLogin').classList.toggle('active', mode === 'login');
  $('authTabRegister').classList.toggle('active', mode === 'register');
  $('authConfirmWrap').classList.toggle('hidden', mode !== 'register');
  $('authSubmitBtn').textContent = mode === 'register' ? 'Создать аккаунт' : 'Войти в лаунчер';
  $('authError').classList.add('hidden');
  updateNickAvailabilityHint();
}

let nickCheckTimer = null;
function updateNickAvailabilityHint() {
  const statusEl = $('authNickStatus');
  const val = $('authUsername').value.trim();
  if (!val) {
    statusEl.textContent = '';
    statusEl.className = 'nick-status';
    return;
  }
  clearTimeout(nickCheckTimer);
  nickCheckTimer = setTimeout(async () => {
    const res = await window.boxLauncher.checkNick(val);
    if (state.authMode === 'register') {
      if (res.available) {
        statusEl.textContent = '✔ Ник свободен и доступен для регистрации';
        statusEl.className = 'nick-status ok';
      } else {
        statusEl.textContent = `✖ ${res.reason}`;
        statusEl.className = 'nick-status err';
      }
    } else {
      if (res.exists) {
        statusEl.textContent = '✔ Аккаунт найден — введите пароль';
        statusEl.className = 'nick-status ok';
      } else {
        statusEl.textContent = 'Аккаунт не найден — переключитесь на «Регистрация»';
        statusEl.className = 'nick-status';
      }
    }
  }, 160);
}

function showAuthView(registeredCount = 0, preferredProvider = null) {
  document.body.classList.add('auth-active');
  $('authScreen').classList.remove('hidden');
  $('mainLayout').classList.add('hidden');
  // Ensure an anime wallpaper is visible on the auth screen
  const wpId = (state.settings.wallpaperId && state.settings.wallpaperId !== 'none') ? state.settings.wallpaperId : 'cyber-anime';
  const wpUrl = state.wallpapers[wpId] || state.wallpapers['cyber-anime'];
  if (wpUrl) $('wallpaperLayer').style.backgroundImage = `url("${wpUrl}")`;
  $('wallpaperDim').style.background = 'rgba(7, 9, 16, 0.56)';
  setAuthMode(registeredCount === 0 ? 'register' : 'login');
  setAuthProvider(preferredProvider || 'microsoft');
}

function showMainView() {
  document.body.classList.remove('auth-active');
  $('authScreen').classList.add('hidden');
  $('mainLayout').classList.remove('hidden');
  applyAllCustomizations();
  renderAllFields();
}

// ==================== MAIN UI RENDERING ====================
function updateAvatars(username) {
  const safe = (username || 'NdzePlayer').replace(/[^a-zA-Z0-9_]/g, '') || 'NdzePlayer';
  const head = $('miniAvatar');
  const body = $('profileSkinImg');
  const homeBody = $('homeSkinImg');
  const custom = state.customAvatarUrl || '';

  if (custom) {
    head.onerror = () => { head.src = FALLBACK_AVATAR; };
    head.src = custom;
    body.classList.add('custom-hd');
    body.onerror = () => { body.src = FALLBACK_AVATAR; };
    body.src = custom;
    if (homeBody) {
      homeBody.classList.add('custom-hd');
      homeBody.onerror = () => { homeBody.src = FALLBACK_AVATAR; };
      homeBody.src = custom;
    }
  } else {
    // Crisp HD 3D isometric head (160px) & 256px body render (no blurry 48px pixelation!)
    head.onerror = () => { head.src = FALLBACK_AVATAR; };
    head.src = `https://mc-heads.net/head/${encodeURIComponent(safe)}/160`;
    body.classList.remove('custom-hd');
    body.onerror = () => { body.src = FALLBACK_AVATAR; };
    body.src = `https://mc-heads.net/body/${encodeURIComponent(safe)}/256`;
    if (homeBody) {
      homeBody.classList.remove('custom-hd');
      homeBody.onerror = () => { homeBody.src = FALLBACK_AVATAR; };
      homeBody.src = `https://mc-heads.net/body/${encodeURIComponent(safe)}/200`;
    }
  }

  $('miniName').textContent = safe;
  $('homeUserBadge').textContent = safe;
  $('profileSkinCaption').textContent = safe;
  $('profileUsernameDisplay').textContent = safe;
  if (state.user && state.user.role) {
    $('miniRole').textContent = state.user.role;
    $('profileRoleBadge').textContent = state.user.role;
    const hrp = $('homeRolePill');
    if (hrp) hrp.textContent = state.user.role;
  }
}

function formatPlaytime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}ч ${m}м`;
}

function renderPlayerStats() {
  const st = state.playerStats || { totalPlaySeconds: 0, launchCount: 0, favVersion: state.settings.selectedVersion };
  const pt = $('statPlaytime'); if (pt) pt.textContent = formatPlaytime(st.totalPlaySeconds);
  const lc = $('statLaunches'); if (lc) lc.textContent = String(st.launchCount || 0);
  const fv = $('statFavVer'); if (fv) fv.textContent = st.favVersion || state.settings.selectedVersion;
}

function renderPcMetrics(m) {
  if (!m) return;
  const cpuT = $('pcCpuText'), cpuB = $('pcCpuBar'), ramT = $('pcRamText'), ramB = $('pcRamBar'), badge = $('pcHealthBadge');
  if (cpuT) cpuT.textContent = `${m.cpuPercent}%`;
  if (cpuB) cpuB.style.width = `${m.cpuPercent}%`;
  if (ramT) ramT.textContent = `${m.ramPercent}%`;
  if (ramB) ramB.style.width = `${m.ramPercent}%`;
  if (badge) {
    const heavy = m.cpuPercent > 85 || m.ramPercent > 88;
    if (heavy) {
      badge.textContent = 'Высокая нагрузка';
      badge.classList.add('warn');
    } else if (state.pcDiag) {
      badge.textContent = `${state.pcDiag.score}/100 • ${state.pcDiag.tier === 'weak' ? 'Слабый' : (state.pcDiag.tier === 'medium' ? 'Норма' : 'Мощный')}`;
      badge.classList.toggle('warn', state.pcDiag.tier === 'weak');
    } else {
      badge.textContent = 'Отлично для PvP';
      badge.classList.remove('warn');
    }
  }
}

function renderScreenshots() {
  const grid = $('shotsGrid');
  if (!grid) return;
  const list = state.screenshots || [];
  if (list.length === 0) {
    grid.innerHTML = '<div class="shots-empty">Нажми F2 в игре — скриншоты появятся здесь</div>';
    return;
  }
  grid.innerHTML = '';
  for (const shot of list) {
    const el = document.createElement('div');
    el.className = 'shot-thumb';
    el.style.backgroundImage = `url("${encodeURI(shot.url)}")`;
    el.title = `${shot.name} (${shot.version})`;
    const verSpan = document.createElement('span');
    verSpan.className = 'shot-ver';
    verSpan.textContent = shot.version;
    el.appendChild(verSpan);
    el.addEventListener('click', () => window.boxLauncher.openFile(shot.path));
    grid.appendChild(el);
  }
}

function renderOptimizerTab(diag) {
  if (!diag) return;
  const scoreEl = $('optScoreVal');
  const boxEl = $('optScoreBox');
  const badgeEl = $('optTierBadge');
  const fpsEl = $('optEstFps');
  const adviceEl = $('optTierAdvice');
  const sideBadge = $('optScoreBadge');

  if (scoreEl) scoreEl.textContent = String(diag.score);
  if (sideBadge) sideBadge.textContent = String(diag.score);
  if (boxEl) {
    boxEl.classList.remove('tier-weak', 'tier-high');
    if (diag.tier === 'weak') boxEl.classList.add('tier-weak');
    else if (diag.tier === 'high') boxEl.classList.add('tier-high');
  }
  if (badgeEl) badgeEl.textContent = diag.tierLabel;
  if (fpsEl) fpsEl.textContent = `Ожидаемо: ${diag.estimatedFps || '150+ FPS'}`;
  if (adviceEl) adviceEl.textContent = diag.tierAdvice || '';

  const freeHint = $('optRamFreeHint');
  if (freeHint) freeHint.textContent = `Свободно: ${diag.hardware.freeRamGb} / ${diag.hardware.totalRamGb} ГБ`;

  // Action plan + warnings
  const actList = $('optActionList');
  if (actList) {
    actList.innerHTML = '';
    for (const w of (diag.warnings || [])) {
      const div = document.createElement('div');
      div.className = 'opt-action-item warn';
      div.textContent = `⚠ ${w}`;
      actList.appendChild(div);
    }
    for (const step of (diag.actionPlan || [])) {
      const div = document.createElement('div');
      div.className = 'opt-action-item';
      div.textContent = `✔ ${step}`;
      actList.appendChild(div);
    }
  }

  // Top 4 RAM consumers
  const procEl = $('optTopProcs');
  if (procEl) {
    procEl.innerHTML = '';
    const procs = diag.topProcesses || [];
    if (procs.length === 0) {
      procEl.innerHTML = '<div class="muted-small">Нет тяжёлых фоновых процессов</div>';
    } else {
      const maxMb = Math.max(512, ...procs.map(p => Number(p.mb) || 0));
      for (const p of procs) {
        const mb = Number(p.mb) || 0;
        const pct = Math.min(100, Math.max(8, Math.round((mb / maxMb) * 100)));
        const row = document.createElement('div');
        row.className = 'proc-row';
        row.innerHTML = `
          <div class="proc-head"><span class="proc-name">${escapeHtml(p.name)}</span><span class="proc-mb">${mb} МБ</span></div>
          <div class="proc-bar-track"><div class="proc-bar-fill" style="width:${pct}%"></div></div>
        `;
        procEl.appendChild(row);
      }
    }
  }

  // 6-card Live Checklist
  const grid = $('optChecklistGrid');
  if (grid && Array.isArray(diag.checklist)) {
    grid.innerHTML = '';
    const statusMap = { ok: 'ОК', warn: 'СОВЕТ', bad: 'ВНИМАНИЕ' };
    for (const item of diag.checklist) {
      const safeStatus = ['ok', 'warn', 'bad'].includes(item.status) ? item.status : 'ok';
      const card = document.createElement('div');
      card.className = `card surface check-card status-${safeStatus}`;
      card.innerHTML = `
        <div class="check-head">
          <span class="check-title">${escapeHtml(item.title)}</span>
          <span class="check-dot">${statusMap[safeStatus]}</span>
        </div>
        <div class="check-val" title="${escapeHtml(item.value)}">${escapeHtml(item.value)}</div>
        <div class="check-hint">${escapeHtml(item.hint)}</div>
      `;
      grid.appendChild(card);
    }
  }

  // Highlight active optimization level card
  const s = state.settings || {};
  const activeLvl = s.potatoMode ? 'potato' : (s.resolutionWidth >= 1920 ? 'esports' : 'balanced');
  document.querySelectorAll('[data-opt-level]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.optLevel === activeLvl);
  });
}

async function runPcDiagnosis(verbose = false) {
  const diag = await window.boxLauncher.diagnosePc();
  state.pcDiag = diag;
  const hwEl = $('pcHwSummary');
  const badge = $('pcHealthBadge');
  if (hwEl) {
    hwEl.textContent = `${diag.tierLabel} (${diag.score}/100) • ${diag.hardware.gpuName}`;
    hwEl.title = `${diag.hardware.cpuModel} (${diag.hardware.cpuCores} потоков) | ${diag.hardware.totalRamGb} ГБ ОЗУ | ${diag.hardware.gpuName}`;
  }
  if (badge) {
    badge.textContent = `${diag.score}/100 • ${diag.tier === 'weak' ? 'Слабый' : (diag.tier === 'medium' ? 'Норма' : 'Мощный')}`;
    badge.classList.toggle('warn', diag.tier === 'weak');
  }
  renderOptimizerTab(diag);

  // Automatically suggest Weak PC Mode if system is low-spec and not yet optimized
  const banner = $('weakPcBanner');
  if (banner && diag.recommendPotato && !state.settings.potatoMode) {
    $('weakPcBannerText').textContent = `${diag.tierLabel} (${diag.hardware.totalRamGb} ГБ RAM, ${diag.hardware.cpuCores} пот.) — ${diag.warnings[0] || diag.tierAdvice}`;
    banner.classList.remove('hidden');
  } else if (banner) {
    banner.classList.add('hidden');
  }

  if (verbose) {
    appendLog(`[PC Check] Оценка: ${diag.score}/100 (${diag.tierLabel}) | Ожидаемо: ${diag.estimatedFps} | CPU: ${diag.hardware.cpuModel} (${diag.hardware.cpuCores} пот.) | RAM: ${diag.hardware.totalRamGb} ГБ (свободно ${diag.hardware.freeRamGb} ГБ) | GPU: ${diag.hardware.gpuName} | Vulkan: ${diag.hardware.vulkanSafe ? 'ДА' : 'НЕТ (OpenGL)'}`);
    for (const w of diag.warnings) appendLog(`[WARN] ${w}`);
    appendLog(`[PC Check] Совет: ${diag.tierAdvice}`);
    showToast(`Проверка готова: ${diag.tierLabel} (${diag.score}/100)`);
  }
}

async function applyAutoOptimize() {
  const res = await window.boxLauncher.autoOptimizePc();
  state.settings = res.settings;
  state.pcDiag = res.diag;
  $('weakPcBanner').classList.add('hidden');
  renderAllFields();
  renderOptimizerTab(res.diag);
  const modeStr = res.settings.potatoMode ? 'Режим Слабого ПК (6 чанков, Low RAM)' : `Оптимум (${res.settings.ramMb} МБ RAM, ${res.settings.renderEngine.toUpperCase()})`;
  appendLog(`[PC Optimizer] Применена авто-оптимизация: ${modeStr}`);
  showToast(`⚡ Готово: ${modeStr}`);
}

async function applyOptimizeLevel(level) {
  const res = await window.boxLauncher.applyOptimizeLevel(level);
  state.settings = res.settings;
  state.pcDiag = res.diag;
  $('weakPcBanner').classList.add('hidden');
  renderAllFields();
  renderOptimizerTab(res.diag);
  const names = { potato: '🥔 Слабый ПК (Potato)', balanced: '⚖ Баланс (Оптимум)', esports: '🚀 Киберспорт (1080p)' };
  appendLog(`[PC Optimizer] Применён уровень: ${names[level] || level} (${res.settings.ramMb} МБ RAM, ${res.settings.renderEngine.toUpperCase()})`);
  showToast(`Применено: ${names[level] || level}`);
}

async function runCleanCache() {
  const res = await window.boxLauncher.cleanCache();
  appendLog(`[PC Optimizer] Очистка кэша/логов: удалено ${res.removedFiles} файлов, освобождено ${res.freedMb} МБ.`);
  showToast(res.removedFiles > 0 ? `🧹 Удалено ${res.removedFiles} файлов (${res.freedMb} МБ)` : '🧹 Кэш и логи уже чистые!');
  await runPcDiagnosis(false);
}
const DISCORD_NEWS_URL = 'https://discord.gg/K8Dr95WcHp';

async function loadDiscordInfo() {
  const info = await window.boxLauncher.fetchDiscordInfo();
  state.discordInfo = info;
  const gEl = $('dsGuildName');
  const chEl = $('dsChannelBadge');
  const onEl = $('dsOnlineCount');
  const memEl = $('dsMemberCount');
  const icoEl = $('dsServerIcon');
  if (gEl) gEl.textContent = info.guildName || 'ndze.box';
  if (chEl) chEl.textContent = `# ${info.channelName || '📢│новости'}`;
  if (onEl) onEl.textContent = info.ok ? String(info.onlineCount) : '—';
  if (memEl) memEl.textContent = info.ok ? String(info.memberCount) : '—';
  if (icoEl && info.iconUrl) {
    icoEl.onerror = () => { icoEl.src = '../assets/icon.png'; };
    icoEl.src = info.iconUrl;
  }
}

async function loadNewsFeed(manual = false) {
  const [items] = await Promise.all([
    window.boxLauncher.fetchNews(),
    loadDiscordInfo()
  ]);

  // Latest news glance card on clean Home
  const latest = (items && items[0]) || null;
  const latestTitle = $('homeLatestNewsTitle');
  const latestBody = $('homeLatestNewsBody');
  if (latestTitle) latestTitle.textContent = latest ? (latest.title || 'Новости Discord') : 'Нет новостей';
  if (latestBody) latestBody.textContent = latest ? (latest.body || '') : 'discord.gg/K8Dr95WcHp';

  // Compact news preview on Home dashboard (if present)
  const listEl = $('newsList');
  if (listEl) {
    listEl.innerHTML = '';
    for (const n of (items || []).slice(0, 3)) {
      const div = document.createElement('div');
      div.className = 'news-item';
      div.innerHTML = `
        <div class="news-meta"><span class="news-tag">${escapeHtml(n.tag || 'НОВОСТЬ')}</span><span class="news-date">${escapeHtml(n.date || '')}</span></div>
        <div class="news-title">${escapeHtml(n.title || '')}</div>
        <div class="news-body">${escapeHtml(n.body || '')}</div>
      `;
      listEl.appendChild(div);
    }
  }

  // Full Discord-styled feed inside #tab-news
  const dsFeed = $('discordNewsFeed');
  if (dsFeed) {
    dsFeed.innerHTML = '';
    const chanName = (state.discordInfo && state.discordInfo.channelName) || '📢│новости';
    const avaSrc = (state.discordInfo && state.discordInfo.iconUrl) || '../assets/icon.png';
    for (const n of (items || [])) {
      const post = document.createElement('div');
      post.className = 'card surface ds-post';
      post.innerHTML = `
        <img class="ds-post-ava" src="${escapeHtml(avaSrc)}" alt="NDZE" />
        <div class="ds-post-body">
          <div class="ds-post-head">
            <span class="ds-author">NDZE Official</span>
            <span class="ds-tag-pill">${escapeHtml(n.tag || 'DISCORD')}</span>
            <span class="muted-small"># ${escapeHtml(n.channel || chanName)} • ${escapeHtml(n.date || '')}</span>
          </div>
          <div class="ds-post-title">${escapeHtml(n.title || '')}</div>
          <div class="ds-post-text">${escapeHtml(n.body || '')}</div>
          <div class="ds-post-foot">
            <span class="muted-small">mc.ndze.com • Discord Новости</span>
            <button class="ds-post-link" type="button">Обсудить в Discord →</button>
          </div>
        </div>
      `;
      const img = post.querySelector('.ds-post-ava');
      if (img) img.onerror = () => { img.src = '../assets/icon.png'; };
      const btn = post.querySelector('.ds-post-link');
      if (btn) btn.addEventListener('click', () => window.boxLauncher.openExternal(DISCORD_NEWS_URL));
      dsFeed.appendChild(post);
    }
  }
  if (manual) showToast('Новости и статус Discord обновлены!');
}

function getSelectedVersionObj() {
  return state.supportedVersions.find(v => v.id === state.settings.selectedVersion) || state.supportedVersions[0];
}

function renderJavaStatus() {
  const pill = $('javaStatusPill');
  const box = $('javaPathDisplay');
  const verObj = getSelectedVersionObj();
  const needMajor = verObj ? verObj.javaMajor : 21;

  if (state.javaInfo && state.javaInfo.major >= needMajor) {
    pill.textContent = `Java ${state.javaInfo.major} ✔`;
    pill.classList.remove('warn');
    box.textContent = `Java ${state.javaInfo.version} — ${state.javaInfo.path}`;
  } else {
    pill.textContent = `Java ${needMajor} (авто)`;
    pill.classList.remove('warn');
    box.textContent = state.javaInfo
      ? `Найдена Java ${state.javaInfo.version}; для ${verObj.id} Java ${needMajor} скачается автоматически.`
      : `Java ${needMajor} скачается автоматически при первом запуске.`;
  }
}

function renderVersions() {
  const grid = $('versionGrid');
  grid.innerHTML = '';
  for (const v of state.supportedVersions) {
    const active = v.id === state.settings.selectedVersion;
    const btn = document.createElement('button');
    btn.className = `version-card ${active ? 'active' : ''}`;
    btn.innerHTML = `<span class="version-num">${v.label}</span><span class="version-tag">Fabric • ${v.tag}</span>`;
    btn.addEventListener('click', async () => {
      if (state.isLaunching || state.gameRunning) return;
      state.settings.selectedVersion = v.id;
      await persistSettings();
      applyAllCustomizations();
      renderVersions();
      renderJavaStatus();
      renderMods();
      updateLaunchIdleText();
      showToast(`Версия: ${v.id} Fabric`);
    });
    grid.appendChild(btn);
  }
  const cur = getSelectedVersionObj();
  if (cur) {
    $('versionJavaHint').textContent = cur.javaMajor === 25
      ? 'Java 25 (авто-установка) • FPS-пак'
      : 'Java 21 • FPS-пак готов';
  }
}

function updateLaunchIdleText() {
  if (!state.isLaunching && !state.gameRunning) {
    const v = state.settings.selectedVersion;
    const verObj = getSelectedVersionObj();
    const eng = ((state.settings.renderEngine || 'vulkan') === 'vulkan' && (!verObj || verObj.vulkan !== false)) ? 'Vulkan' : 'Sodium';
    $('progressStage').textContent = `Готов • Minecraft ${v} (${eng})`;
    $('progressDetail').textContent = state.settings.autoConnect ? 'Авто-вход → mc.ndze.com' : 'Главное меню';
  }
}

function renderMods() {
  const grid = $('modsGrid');
  grid.innerHTML = '';
  let activeCount = 0;
  const verObj = getSelectedVersionObj();
  const wantVk = (state.settings.renderEngine || 'vulkan') === 'vulkan';
  const useVk = wantVk && (verObj ? verObj.vulkan !== false : true);

  for (const mod of state.curatedMods) {
    let enabled = mod.required || state.settings.enabledMods[mod.slug] !== false;
    let locked = mod.required;
    let extraNote = '';

    if (mod.slug === 'vulkanmod') {
      enabled = useVk;
      locked = true;
      extraNote = useVk ? '' : ' (недоступен для 26.3 или выбран OpenGL)';
    } else if (mod.engine === 'opengl' && useVk) {
      enabled = false;
      locked = true;
      extraNote = ' (авто-выкл в режиме Vulkan)';
    }

    if (enabled) activeCount++;
    const card = document.createElement('div');
    card.className = 'mod-card surface';
    card.innerHTML = `
      <div>
        <div class="mod-head"><span class="mod-name">${mod.name}</span><span class="mod-badge">${mod.badge}</span></div>
        <div class="mod-desc">${mod.description}${extraNote}</div>
      </div>
      <label class="switch">
        <input type="checkbox" ${enabled ? 'checked' : ''} ${locked ? 'disabled' : ''} />
        <span class="switch-slider"></span>
      </label>`;
    const input = card.querySelector('input');
    input.addEventListener('change', async () => {
      state.settings.enabledMods[mod.slug] = input.checked;
      await persistSettings();
      renderMods();
    });
    grid.appendChild(card);
  }
  $('modsCountBadge').textContent = String(activeCount);
  $('heroModsStat').textContent = String(activeCount);
}

function renderAccountsList() {
  const wrap = $('accountsList');
  const pill = $('profileProviderPill');
  const localWrap = $('localPassChangeWrap');
  const extWrap = $('externalAccountManageWrap');
  const provBtn = $('btnOpenProviderSite');
  const uuidLbl = $('profileUuidLabel');

  const prov = (state.user && state.user.provider) || 'local';
  if (pill) {
    pill.className = `prov-badge ${prov === 'microsoft' ? 'ms' : (prov === 'elyby' ? 'ely' : 'local')}`;
    pill.textContent = prov === 'microsoft' ? '🪟 Лицензия Microsoft' : (prov === 'elyby' ? '✦ Ely.by (authlib-injector)' : '🛡 NDZE Локальный');
  }
  if (uuidLbl) {
    uuidLbl.textContent = prov === 'microsoft' ? 'Официальный UUID (Mojang/Microsoft)' : (prov === 'elyby' ? 'Официальный UUID (Ely.by)' : 'Оффлайн UUID (mc.ndze.com)');
  }
  if (localWrap) localWrap.classList.toggle('hidden', prov !== 'local');
  if (extWrap) extWrap.classList.toggle('hidden', prov === 'local');
  if (provBtn) {
    provBtn.textContent = prov === 'microsoft' ? 'Открыть account.microsoft.com ↗' : 'Открыть account.ely.by ↗';
    provBtn.dataset.providerUrl = prov === 'microsoft' ? 'https://account.microsoft.com' : 'https://account.ely.by/skins';
  }

  if (!wrap) return;
  wrap.innerHTML = '';
  const list = state.accounts || [];
  if (list.length === 0) {
    wrap.innerHTML = '<div class="muted-small">Нет сохранённых аккаунтов</div>';
    return;
  }

  for (const acc of list) {
    const isActive = state.user && state.user.username === acc.username && (state.user.provider || 'local') === (acc.provider || 'local');
    const provText = acc.provider === 'microsoft' ? 'Microsoft Лицензия' : (acc.provider === 'elyby' ? 'Ely.by' : 'NDZE Локальный');
    const item = document.createElement('div');
    item.className = `acc-item ${isActive ? 'active' : ''}`;
    item.innerHTML = `
      <div class="acc-item-left">
        <div>
          <div class="acc-item-name">${escapeHtml(acc.username)}</div>
          <div class="acc-item-prov">${escapeHtml(provText)}</div>
        </div>
      </div>
      <div class="acc-item-actions"></div>
    `;
    const acts = item.querySelector('.acc-item-actions');
    if (isActive) {
      const tag = document.createElement('span');
      tag.className = 'mini-chip';
      tag.style.padding = '3px 7px';
      tag.textContent = 'Активен';
      acts.appendChild(tag);
    } else if (acc.provider === 'microsoft' || acc.provider === 'elyby') {
      const sw = document.createElement('button');
      sw.className = 'mini-pill-btn';
      sw.textContent = 'Выбрать';
      sw.addEventListener('click', async () => {
        const res = await window.boxLauncher.switchAccount(acc.provider, acc.uuid || acc.username);
        if (res.ok && res.user) {
          state.user = res.user;
          state.uuid = res.uuid;
          state.accounts = res.accounts || state.accounts;
          state.settings.username = res.user.username;
          renderAllFields();
          showToast(`Переключено на ${res.user.username} (${provText})`);
        } else {
          showToast(`Ошибка: ${res.error}`);
        }
      });
      acts.appendChild(sw);
    }

    if (acc.provider === 'microsoft' || acc.provider === 'elyby') {
      const del = document.createElement('button');
      del.className = 'mini-pill-btn';
      del.title = 'Удалить аккаунт';
      del.textContent = '✕';
      del.addEventListener('click', async () => {
        const res = await window.boxLauncher.removeAccount(acc.provider, acc.uuid);
        state.accounts = res.accounts || [];
        if (res.loggedOut) {
          state.user = null;
          showAuthView(state.accounts.length, acc.provider);
        } else {
          renderAccountsList();
        }
        showToast('Аккаунт удалён');
      });
      acts.appendChild(del);
    }
    wrap.appendChild(item);
  }
}

function renderAllFields() {
  const s = state.settings;
  const activeNick = (state.user && state.user.username) || s.username;
  $('profileUuid').textContent = state.uuid;

  const slider = $('ramSlider');
  slider.max = String(state.sys.maxSelectableRamMb);
  slider.value = String(Math.min(state.sys.maxSelectableRamMb, Math.max(1536, s.ramMb)));
  $('ramValueLabel').textContent = `${slider.value} MB`;
  $('ramRecLabel').textContent = `Рек: ${state.sys.recommendedRamMb} MB`;
  $('sysRamInfo').textContent = `ПК: ${state.sys.totalRamMb} MB RAM • ${state.sys.cpuCores} потоков`;
  $('gameDirNote').textContent = `Папка (${s.selectedVersion}): ${state.sys.gameDir}`;

  $('chkAutoConnect').checked = Boolean(s.autoConnect);
  const potChk = $('chkPotatoMode');
  if (potChk) potChk.checked = Boolean(s.potatoMode);
  const prioChk = $('chkHighPriority');
  if (prioChk) prioChk.checked = s.highPriority !== false;
  $('chkCloseOnLaunch').checked = Boolean(s.closeOnLaunch);
  $('chkFullscreen').checked = Boolean(s.fullscreen);
  const resSel = $('selResolution');
  const resVal = `${s.resolutionWidth}x${s.resolutionHeight}`;
  const hasOpt = Array.from(resSel.options).some(o => o.value === resVal);
  resSel.value = hasOpt ? resVal : '1280x720';

  $('heroRamStat').textContent = `${s.ramMb}M`;
  $('heroAutoStat').textContent = s.autoConnect ? 'ВКЛ' : 'ВЫКЛ';

  document.querySelectorAll('#jvmPresetRow .preset-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.preset === s.jvmPreset);
  });

  applyAllCustomizations();
  updateAvatars(activeNick);
  renderAccountsList();
  renderPlayerStats();
  renderScreenshots();
  renderVersions();
  renderJavaStatus();
  renderMods();
  if (state.pcDiag) renderOptimizerTab(state.pcDiag);
  updateLaunchUi();
  updateLaunchIdleText();
}

function updateLaunchUi() {
  const playBtn = $('btnPlay');
  const stopBtn = $('btnKillGame');
  const text = $('playBtnText');

  if (state.isLaunching) {
    playBtn.disabled = true; text.textContent = 'ЗАГРУЗКА...'; stopBtn.classList.add('hidden');
  } else if (state.gameRunning) {
    playBtn.disabled = true; text.textContent = 'В ИГРЕ'; stopBtn.classList.remove('hidden');
  } else {
    playBtn.disabled = false; text.textContent = 'ИГРАТЬ'; stopBtn.classList.add('hidden');
  }
}

async function persistSettings() {
  const res = await window.boxLauncher.saveSettings(state.settings);
  state.settings = res.settings;
  state.sys = res.sys || state.sys;
  state.javaInfo = res.javaInfo !== undefined ? res.javaInfo : state.javaInfo;
  state.wallpapers = res.wallpapers || state.wallpapers;
  if (res.customAvatarUrl !== undefined) state.customAvatarUrl = res.customAvatarUrl;
  state.uuid = res.uuid;
  $('profileUuid').textContent = state.uuid;
  $('heroRamStat').textContent = `${state.settings.ramMb}M`;
  $('heroAutoStat').textContent = state.settings.autoConnect ? 'ВКЛ' : 'ВЫКЛ';
  $('gameDirNote').textContent = `Папка (${state.settings.selectedVersion}): ${state.sys.gameDir}`;
}

function switchTab(tabId) {
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tabId}`));
}

async function startInAppUpdate() {
  if (!state.pendingUpdate || !state.pendingUpdate.downloadUrl) return;
  for (const id of ['btnInstallUpdate', 'btnSettingsInstallUpdate']) {
    const b = $(id);
    if (b) { b.disabled = true; b.textContent = 'Загрузка 0%...'; }
  }
  const res = await window.boxLauncher.downloadUpdate(state.pendingUpdate.downloadUrl, state.pendingUpdate.assetName);
  if (!res.ok) {
    for (const id of ['btnInstallUpdate', 'btnSettingsInstallUpdate']) {
      const b = $(id);
      if (b) { b.disabled = false; b.textContent = '⬇ Обновить'; }
    }
    showToast(`Ошибка обновления: ${res.error}`);
  }
}

async function runUpdateCheck(manual = false) {
  const st = $('updateSettingsStatus');
  if (st) st.textContent = `Текущая: v${state.appVersion} • Проверка GitHub...`;
  const res = await window.boxLauncher.checkUpdate();
  if (res.ok && res.hasUpdate) {
    state.pendingUpdate = res;
    $('updateBannerText').textContent = `Доступна версия v${res.latestVersion} (у вас v${res.currentVersion})`;
    $('updateBanner').classList.remove('hidden');
    if (st) st.textContent = `Доступна версия v${res.latestVersion} (сейчас v${res.currentVersion})`;
    $('btnSettingsInstallUpdate').classList.remove('hidden');
    appendLog(`[Updater] Найдено обновление v${res.latestVersion}`);
    if (manual) showToast(`Доступна версия v${res.latestVersion}!`);
  } else {
    if (st) st.textContent = res.ok ? `Установлена последняя версия v${res.currentVersion}` : `Версия v${state.appVersion}`;
    if (manual) showToast(res.ok ? `У вас последняя версия v${res.currentVersion}` : 'Нет связи с GitHub');
  }
}

function bindEvents() {
  $('btnMinimize').addEventListener('click', () => window.boxLauncher.minimize());
  $('btnClose').addEventListener('click', () => window.boxLauncher.close());

  // Auth events (Microsoft, Ely.by, Local NDZE)
  document.querySelectorAll('[data-auth-prov]').forEach(btn => {
    btn.addEventListener('click', () => setAuthProvider(btn.dataset.authProv));
  });
  $('authTabLogin').addEventListener('click', () => setAuthMode('login'));
  $('authTabRegister').addEventListener('click', () => setAuthMode('register'));
  $('authUsername').addEventListener('input', updateNickAvailabilityHint);

  const runMicrosoftLogin = async (remember = true) => {
    const errEl = $('authError');
    if (errEl) errEl.classList.add('hidden');
    const msBtn = $('btnMsLogin');
    const msText = $('btnMsLoginText');
    if (msBtn) msBtn.disabled = true;
    if (msText) msText.textContent = 'Ожидание входа на login.live.com...';
    const res = await window.boxLauncher.microsoftLogin(remember);
    if (msBtn) msBtn.disabled = false;
    if (msText) msText.textContent = 'Войти через Microsoft';
    if (!res.ok) {
      if (!res.canceled) {
        if (errEl && !$('authScreen').classList.contains('hidden')) {
          errEl.textContent = res.error;
          errEl.classList.remove('hidden');
        } else {
          showToast(`Ошибка Microsoft: ${res.error}`);
        }
      }
      return;
    }
    state.user = res.user;
    state.uuid = res.uuid;
    state.accounts = res.accounts || state.accounts;
    state.settings.username = res.user.username;
    appendLog(`[Auth] Официальный вход Microsoft выполнен: ${res.user.username} (${res.uuid})`);
    showToast(`✔ Лицензия Microsoft: ${res.user.username}`);
    showMainView();
  };

  const msBtn = $('btnMsLogin');
  if (msBtn) msBtn.addEventListener('click', () => runMicrosoftLogin($('msRemember')?.checked !== false));

  const elyForm = $('elyAuthForm');
  if (elyForm) {
    elyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const login = $('elyLoginInput').value.trim();
      const pass = $('elyPasswordInput').value;
      const totp = $('elyTotpInput').value.trim();
      const remember = $('elyRemember')?.checked !== false;
      const errEl = $('authError');
      errEl.classList.add('hidden');
      const btn = $('btnElySubmit');
      btn.disabled = true;
      btn.textContent = 'Подключение к authserver.ely.by...';
      const res = await window.boxLauncher.elyLogin(login, pass, totp, remember);
      btn.disabled = false;
      btn.textContent = 'Войти через Ely.by';
      if (!res.ok) {
        if (res.needs2fa) {
          $('elyTotpWrap').classList.remove('hidden');
          $('elyTotpInput').focus();
        }
        errEl.textContent = res.error;
        errEl.classList.remove('hidden');
        return;
      }
      $('elyPasswordInput').value = '';
      $('elyTotpInput').value = '';
      $('elyTotpWrap').classList.add('hidden');
      state.user = res.user;
      state.uuid = res.uuid;
      state.accounts = res.accounts || state.accounts;
      state.settings.username = res.user.username;
      appendLog(`[Auth] Официальный вход Ely.by выполнен: ${res.user.username} (${res.uuid})`);
      showToast(`✦ Ely.by вход: ${res.user.username}`);
      showMainView();
    });
  }

  const addMsBtn = $('btnProfileAddMs');
  if (addMsBtn) addMsBtn.addEventListener('click', () => runMicrosoftLogin(true));
  const addElyBtn = $('btnProfileAddEly');
  if (addElyBtn) addElyBtn.addEventListener('click', () => showAuthView(1, 'elyby'));
  const openProvSite = $('btnOpenProviderSite');
  if (openProvSite) {
    openProvSite.addEventListener('click', () => {
      const url = openProvSite.dataset.providerUrl || 'https://account.ely.by/skins';
      window.boxLauncher.openExternal(url);
    });
  }

  document.querySelectorAll('.wp-dot').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.wallpaperId = btn.dataset.authWp;
      state.settings.bgStyle = 'wallpaper';
      const wpUrl = state.wallpapers[state.settings.wallpaperId];
      if (wpUrl) $('wallpaperLayer').style.backgroundImage = `url("${wpUrl}")`;
      document.querySelectorAll('.wp-dot').forEach(b => b.classList.toggle('active', b === btn));
      await persistSettings();
    });
  });

  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nick = $('authUsername').value.trim();
    const pass = $('authPassword').value;
    const remember = $('authRemember').checked;
    const errEl = $('authError');
    errEl.classList.add('hidden');

    if (state.authMode === 'register') {
      const confirm = $('authPasswordConfirm').value;
      if (pass !== confirm) {
        errEl.textContent = 'Пароли не совпадают!';
        errEl.classList.remove('hidden');
        return;
      }
      const res = await window.boxLauncher.register(nick, pass, remember);
      if (!res.ok) {
        errEl.textContent = res.error;
        errEl.classList.remove('hidden');
        return;
      }
      state.user = res.user;
      state.uuid = res.uuid;
      state.accounts = res.accounts || state.accounts;
      state.settings.username = res.user.username;
      appendLog(`[Auth] Аккаунт "${res.user.username}" успешно зарегистрирован!`);
      showToast(`Добро пожаловать, ${res.user.username}!`);
      showMainView();
    } else {
      const res = await window.boxLauncher.login(nick, pass, remember);
      if (!res.ok) {
        errEl.textContent = res.error;
        errEl.classList.remove('hidden');
        return;
      }
      state.user = res.user;
      state.uuid = res.uuid;
      state.accounts = res.accounts || state.accounts;
      state.settings.username = res.user.username;
      appendLog(`[Auth] Вход выполнен: ${res.user.username}`);
      showToast(`С возвращением, ${res.user.username}!`);
      showMainView();
    }
  });

  const handleLogout = async () => {
    await window.boxLauncher.logout();
    state.user = null;
    $('authUsername').value = '';
    $('authPassword').value = '';
    $('authPasswordConfirm').value = '';
    $('authError').classList.add('hidden');
    $('authNickStatus').textContent = '';
    const oldP = $('oldPassInput'); if (oldP) oldP.value = '';
    const newP = $('newPassInput'); if (newP) newP.value = '';
    switchTab('home');
    showAuthView(1);
    showToast('Вы вышли из аккаунта');
  };
  $('btnSidebarLogout').addEventListener('click', handleLogout);
  $('btnProfileLogout').addEventListener('click', handleLogout);

  $('btnChangePass').addEventListener('click', async () => {
    const oldP = $('oldPassInput').value;
    const newP = $('newPassInput').value;
    const res = await window.boxLauncher.changePassword(oldP, newP);
    if (!res.ok) {
      showToast(`Ошибка: ${res.error}`);
    } else {
      $('oldPassInput').value = '';
      $('newPassInput').value = '';
      showToast('Пароль успешно изменён!');
    }
  });

  const upAva = $('btnUploadAvatar');
  if (upAva) {
    upAva.addEventListener('click', async () => {
      const res = await window.boxLauncher.browseAvatar();
      if (!res) return;
      state.settings = res.settings;
      state.customAvatarUrl = res.customAvatarUrl || '';
      updateAvatars((state.user && state.user.username) || state.settings.username);
      showToast('HD аватарка установлена!');
    });
  }
  const rstAva = $('btnResetAvatar');
  if (rstAva) {
    rstAva.addEventListener('click', async () => {
      const res = await window.boxLauncher.resetAvatar();
      state.settings = res.settings;
      state.customAvatarUrl = '';
      updateAvatars((state.user && state.user.username) || state.settings.username);
      showToast('Возвращён 3D-скин игрока');
    });
  }

  // Navigation
  document.querySelectorAll('.nav-item').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  $('sidebarProfileBtn').addEventListener('click', () => switchTab('profile'));

  $('btnOpenGameDir').addEventListener('click', () => window.boxLauncher.openFolder('game'));
  $('btnOpenPacksDir').addEventListener('click', () => window.boxLauncher.openFolder('resourcepacks'));
  $('btnOpenModsDir').addEventListener('click', () => window.boxLauncher.openFolder('mods'));

  $('btnCopyIp').addEventListener('click', () => safeCopy('mc.ndze.com', 'IP скопирован: mc.ndze.com'));

  // Home Quick Wallpapers, Social Links, Shots Folder & 1-Click Presets
  document.querySelectorAll('[data-home-wp]').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.wallpaperId = btn.dataset.homeWp;
      state.settings.bgStyle = 'wallpaper';
      applyAllCustomizations();
      await persistSettings();
      showToast(`Обои: ${btn.textContent}`);
    });
  });

  document.querySelectorAll('[data-open-url]').forEach(btn => {
    btn.addEventListener('click', () => window.boxLauncher.openExternal(btn.dataset.openUrl));
  });

  const homeCustomBtn = $('btnHomeOpenCustom');
  if (homeCustomBtn) homeCustomBtn.addEventListener('click', () => switchTab('customize'));

  const openAllNewsBtn = $('btnOpenAllNews');
  if (openAllNewsBtn) openAllNewsBtn.addEventListener('click', (e) => { e.stopPropagation(); switchTab('news'); });
  const homeCardStats = $('homeCardStats');
  if (homeCardStats) homeCardStats.addEventListener('click', () => switchTab('profile'));
  const homeCardPc = $('homeCardPc');
  if (homeCardPc) homeCardPc.addEventListener('click', () => { switchTab('optimizer'); runPcDiagnosis(false); });
  const homeCardNews = $('homeCardNews');
  if (homeCardNews) homeCardNews.addEventListener('click', () => switchTab('news'));
  const refreshNewsBtn = $('btnRefreshNews');
  if (refreshNewsBtn) refreshNewsBtn.addEventListener('click', () => loadNewsFeed(true));
  const openDsHead = $('btnOpenDiscordHeader');
  if (openDsHead) openDsHead.addEventListener('click', () => window.boxLauncher.openExternal(DISCORD_NEWS_URL));
  const joinDsNews = $('btnJoinDiscordNews');
  if (joinDsNews) joinDsNews.addEventListener('click', () => window.boxLauncher.openExternal(DISCORD_NEWS_URL));
  const copyDsLink = $('btnCopyDiscordLink');
  if (copyDsLink) copyDsLink.addEventListener('click', () => safeCopy(DISCORD_NEWS_URL, 'Ссылка Discord скопирована!'));

  const openShotsBtn = $('btnOpenShotsDir');
  if (openShotsBtn) openShotsBtn.addEventListener('click', () => window.boxLauncher.openFolder('screenshots'));

  const pcCheckBtn = $('btnRunPcCheck');
  if (pcCheckBtn) pcCheckBtn.addEventListener('click', () => { switchTab('optimizer'); runPcDiagnosis(true); });
  const autoOptBtn = $('btnAutoOptimizePc');
  if (autoOptBtn) autoOptBtn.addEventListener('click', applyAutoOptimize);
  const weakApplyBtn = $('btnApplyWeakMode');
  if (weakApplyBtn) weakApplyBtn.addEventListener('click', applyAutoOptimize);
  const weakDismissBtn = $('btnDismissWeakBanner');
  if (weakDismissBtn) weakDismissBtn.addEventListener('click', () => $('weakPcBanner').classList.add('hidden'));

  const optRunBtn = $('btnOptRunCheck');
  if (optRunBtn) optRunBtn.addEventListener('click', () => runPcDiagnosis(true));
  const optAutoBtn = $('btnOptAutoApply');
  if (optAutoBtn) optAutoBtn.addEventListener('click', applyAutoOptimize);
  const optCleanBtn = $('btnOptCleanCache');
  if (optCleanBtn) optCleanBtn.addEventListener('click', runCleanCache);

  document.querySelectorAll('[data-opt-level]').forEach(btn => {
    btn.addEventListener('click', () => applyOptimizeLevel(btn.dataset.optLevel));
  });

  const prioChk = $('chkHighPriority');
  if (prioChk) {
    prioChk.addEventListener('change', async (e) => {
      state.settings.highPriority = e.target.checked;
      await persistSettings();
      showToast(state.settings.highPriority ? '🚀 Приоритет AboveNormal включён' : 'Обычный приоритет CPU');
    });
  }

  const potChk = $('chkPotatoMode');
  if (potChk) {
    potChk.addEventListener('change', async (e) => {
      state.settings.potatoMode = e.target.checked;
      if (state.settings.potatoMode) {
        state.settings.bgStyle = 'clean';
        state.settings.neonGlow = false;
        state.settings.jvmPreset = 'low-ram';
        state.settings.closeOnLaunch = true;
      }
      await persistSettings();
      renderAllFields();
      showToast(state.settings.potatoMode ? '⚡ Режим Слабого ПК ВКЛЮЧЁН' : 'Режим Слабого ПК выключен');
    });
  }

  document.querySelectorAll('[data-qpreset]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const p = btn.dataset.qpreset;
      if (p === 'ultra-fps') {
        state.settings.renderEngine = 'vulkan';
        for (const m of state.curatedMods) state.settings.enabledMods[m.slug] = true;
        state.settings.jvmPreset = 'pvp-g1gc';
        state.settings.closeOnLaunch = true;
        state.settings.resolutionWidth = 1280;
        state.settings.resolutionHeight = 720;
        state.settings.fullscreen = false;
        showToast('Пресет: ⚡ Vulkan Ультра активирован!');
      } else if (p === 'pvp-arena') {
        state.settings.selectedVersion = '1.21.4';
        state.settings.renderEngine = 'vulkan';
        state.settings.autoConnect = true;
        state.settings.visuals = { enabled: true, crosshair: 'cross', minimalHotbar: true, lowFire: true, clearOverlay: true, cleanCamera: true };
        showToast('Пресет: ⚔ PvP Минимал (1.21.4 Vulkan + Визуалы)');
      } else if (p === 'max-visual') {
        state.settings.bgStyle = 'wallpaper';
        if (state.settings.wallpaperId === 'none') state.settings.wallpaperId = 'cyber-anime';
        state.settings.neonGlow = true;
        state.settings.resolutionWidth = 1920;
        state.settings.resolutionHeight = 1080;
        showToast('Пресет: ✦ Макс Стиль (1080p + Аниме-обои)');
      }
      await persistSettings();
      renderAllFields();
    });
  });

  // Vulkan / OpenGL engine switch
  document.querySelectorAll('[data-engine-pick]').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.renderEngine = btn.dataset.enginePick;
      applyAllCustomizations();
      renderMods();
      await persistSettings();
      showToast(`Рендерер: ${state.settings.renderEngine === 'vulkan' ? 'Vulkan API (VulkanMod)' : 'OpenGL (Sodium)'}`);
    });
  });

  // Minimalist In-Game Visuals controls
  const bindVisChk = (id, key) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', async (e) => {
      state.settings.visuals = state.settings.visuals || {};
      state.settings.visuals[key] = e.target.checked;
      await persistSettings();
    });
  };
  bindVisChk('chkVisEnabled', 'enabled');
  bindVisChk('chkVisHotbar', 'minimalHotbar');
  bindVisChk('chkVisLowFire', 'lowFire');
  bindVisChk('chkVisClear', 'clearOverlay');
  bindVisChk('chkVisCamera', 'cleanCamera');

  document.querySelectorAll('[data-cross-pick]').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.visuals = state.settings.visuals || {};
      state.settings.visuals.crosshair = btn.dataset.crossPick;
      applyAllCustomizations();
      await persistSettings();
      showToast(`Прицел: ${btn.textContent}`);
    });
  });

  // Customization Studio Controls
  $('btnBrowseWallpaper').addEventListener('click', async () => {
    const res = await window.boxLauncher.browseWallpaper();
    if (!res) return;
    state.settings = res.settings;
    state.wallpapers = res.wallpapers;
    applyAllCustomizations();
    showToast('Свои обои установлены!');
  });

  document.querySelectorAll('.wp-card').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pick = btn.dataset.wpPick;
      if (pick === 'custom' && !state.wallpapers.custom) {
        $('btnBrowseWallpaper').click();
        return;
      }
      state.settings.wallpaperId = pick;
      state.settings.bgStyle = pick === 'none' ? 'clean' : 'wallpaper';
      applyAllCustomizations();
      await persistSettings();
    });
  });

  $('dimSlider').addEventListener('input', (e) => {
    state.settings.wallpaperDim = Number(e.target.value);
    applyAllCustomizations();
  });
  $('dimSlider').addEventListener('change', () => persistSettings());

  document.querySelectorAll('.theme-chip').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.accentTheme = btn.dataset.themePick;
      applyAllCustomizations();
      await persistSettings();
    });
  });

  const bindSeg = (attr, key) => {
    document.querySelectorAll(`[data-${attr}-pick]`).forEach(btn => {
      btn.addEventListener('click', async () => {
        state.settings[key] = btn.getAttribute(`data-${attr}-pick`);
        applyAllCustomizations();
        await persistSettings();
      });
    });
  };
  bindSeg('radius', 'borderRadius');
  bindSeg('font', 'fontStyle');
  bindSeg('density', 'uiDensity');
  bindSeg('sidebar', 'sidebarPosition');
  bindSeg('playbtn', 'playBtnStyle');
  bindSeg('bg', 'bgStyle');

  $('chkNeonGlow').addEventListener('change', async (e) => {
    state.settings.neonGlow = e.target.checked;
    applyAllCustomizations();
    await persistSettings();
  });

  // Settings
  $('ramSlider').addEventListener('input', (e) => { $('ramValueLabel').textContent = `${e.target.value} MB`; });
  $('ramSlider').addEventListener('change', async (e) => { state.settings.ramMb = Number(e.target.value); await persistSettings(); });

  document.querySelectorAll('#jvmPresetRow .preset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.jvmPreset = btn.dataset.preset;
      document.querySelectorAll('#jvmPresetRow .preset-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      await persistSettings();
    });
  });

  $('chkAutoConnect').addEventListener('change', async (e) => { state.settings.autoConnect = e.target.checked; await persistSettings(); updateLaunchIdleText(); });
  $('chkCloseOnLaunch').addEventListener('change', async (e) => { state.settings.closeOnLaunch = e.target.checked; await persistSettings(); });
  $('chkFullscreen').addEventListener('change', async (e) => { state.settings.fullscreen = e.target.checked; await persistSettings(); });
  $('selResolution').addEventListener('change', async (e) => {
    const [w, h] = e.target.value.split('x').map(Number);
    state.settings.resolutionWidth = w; state.settings.resolutionHeight = h;
    await persistSettings();
  });

  $('btnAutoJava').addEventListener('click', async () => {
    state.settings.javaPath = '';
    state.javaInfo = await window.boxLauncher.detectJava('');
    await persistSettings();
    renderJavaStatus();
  });
  $('btnBrowseJava').addEventListener('click', async () => {
    const info = await window.boxLauncher.browseJava();
    if (!info) return;
    state.javaInfo = info; state.settings.javaPath = info.path;
    await persistSettings();
    renderJavaStatus();
  });

  $('btnClearLogs').addEventListener('click', () => { state.logs = []; $('consoleOutput').innerHTML = ''; });
  $('btnCopyLogs').addEventListener('click', () => safeCopy(state.logs.join('\n'), 'Логи скопированы'));

  // Launch & Stop
  $('btnPlay').addEventListener('click', async () => {
    $('progressFill').style.width = '4%';
    $('progressStage').textContent = `Подготовка ${state.settings.selectedVersion}...`;
    $('progressDetail').textContent = 'Проверка файлов';
    const res = await window.boxLauncher.launchGame(state.settings);
    if (!res.ok) {
      showToast(`Ошибка: ${res.error}`);
      $('progressStage').textContent = 'Ошибка запуска';
      $('progressDetail').textContent = res.error;
      $('progressFill').style.width = '0%';
      switchTab('console');
    }
  });
  $('btnKillGame').addEventListener('click', () => window.boxLauncher.killGame());

  // Updater
  $('btnCheckUpdate').addEventListener('click', () => runUpdateCheck(true));
  $('btnSettingsCheckUpdate').addEventListener('click', () => runUpdateCheck(true));
  $('btnInstallUpdate').addEventListener('click', startInAppUpdate);
  $('btnSettingsInstallUpdate').addEventListener('click', startInAppUpdate);

  window.boxLauncher.onUpdateProgress((p) => {
    for (const id of ['btnInstallUpdate', 'btnSettingsInstallUpdate']) {
      const b = $(id);
      if (b) b.textContent = `Загрузка ${p.percent}%...`;
    }
  });

  window.boxLauncher.onProgress((p) => {
    $('progressStage').textContent = p.stage || 'Загрузка...';
    $('progressDetail').textContent = p.detail || '';
    $('progressFill').style.width = `${Math.max(0, Math.min(100, p.percent || 0))}%`;
  });

  window.boxLauncher.onLog((line) => appendLog(line));

  window.boxLauncher.onState((st) => {
    state.isLaunching = Boolean(st.isLaunching);
    state.gameRunning = Boolean(st.gameRunning);
    if (st.playerStats) { state.playerStats = st.playerStats; renderPlayerStats(); }
    if (st.screenshots) { state.screenshots = st.screenshots; renderScreenshots(); }
    updateLaunchUi();
    if (!st.isLaunching && !st.gameRunning && st.exitCode !== undefined) {
      updateLaunchIdleText();
      $('progressFill').style.width = '0%';
    }
  });
}

async function bootstrap() {
  bindEvents();
  const data = await window.boxLauncher.init();
  state.settings = data.settings;
  state.sys = data.sys;
  state.javaInfo = data.javaInfo;
  state.user = data.user;
  state.accounts = data.accounts || [];
  state.playerStats = data.playerStats || null;
  state.screenshots = data.screenshots || [];
  state.wallpapers = data.wallpapers || {};
  state.customAvatarUrl = data.customAvatarUrl || '';
  state.supportedVersions = data.supportedVersions || [];
  state.curatedMods = data.curatedMods || [];
  state.uuid = data.uuid;
  state.appVersion = data.appVersion || '3.0.0';
  state.isLaunching = data.isLaunching;
  state.gameRunning = data.gameRunning;

  $('appVersionPill').textContent = `v${state.appVersion}`;
  applyAllCustomizations();
  renderPcMetrics(data.pcMetrics);
  runPcDiagnosis(false);
  loadNewsFeed();

  // Lightweight live PC monitor (slows down in Potato Mode to save CPU)
  setInterval(async () => {
    if (!document.hidden && state.user) {
      const m = await window.boxLauncher.getPcMetrics();
      renderPcMetrics(m);
    }
  }, state.settings.potatoMode ? 6000 : 3000);

  if (state.user && state.user.username) {
    showMainView();
  } else {
    showAuthView(data.registeredCount || 0);
  }

  appendLog(`[Launcher] NDZE Launcher v${state.appVersion} готов (Vulkan API • mc.ndze.com)`);
  runUpdateCheck(false);
}

bootstrap();
