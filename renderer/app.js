const state = {
  settings: null,
  sys: null,
  javaInfo: null,
  curatedMods: [],
  uuid: '',
  appVersion: '2.0.0',
  pendingUpdate: null,
  isLaunching: false,
  gameRunning: false,
  logs: []
};

const $ = (id) => document.getElementById(id);

const FALLBACK_AVATAR =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
      <rect width="64" height="64" rx="10" fill="#182038"/>
      <rect x="14" y="14" width="36" height="36" rx="4" fill="#d9a066"/>
      <rect x="14" y="14" width="36" height="10" fill="#4a2e19"/>
      <rect x="20" y="28" width="7" height="6" fill="#fff"/>
      <rect x="23" y="28" width="4" height="6" fill="#2563eb"/>
      <rect x="37" y="28" width="7" height="6" fill="#fff"/>
      <rect x="37" y="28" width="4" height="6" fill="#2563eb"/>
      <rect x="26" y="40" width="12" height="4" fill="#7c4a2d"/>
    </svg>`
  );

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

function appendLog(line) {
  if (!line) return;
  const lines = String(line).split(/\r?\n/);
  const box = $('consoleOutput');
  for (const l of lines) {
    if (!l.trim()) continue;
    state.logs.push(l);
    if (state.logs.length > 600) state.logs.shift();
    const div = document.createElement('div');
    div.className = 'log-line';
    if (/ERROR|Exception|Fatal/i.test(l)) div.classList.add('err');
    else if (/WARN/i.test(l)) div.classList.add('warn');
    else if (/\[Launcher\]|Готов|успеш/i.test(l)) div.classList.add('ok');
    div.textContent = l;
    box.appendChild(div);
  }
  box.scrollTop = box.scrollHeight;
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'cyber-gold');
  document.querySelectorAll('.theme-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.themePick === theme);
  });
}

function applyAppearance(bgStyle, neonGlow) {
  document.documentElement.setAttribute('data-bg', bgStyle || 'grid-orbs');
  document.documentElement.setAttribute('data-glow', neonGlow === false ? 'off' : 'on');
  document.querySelectorAll('.bg-chip').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.bgPick === (bgStyle || 'grid-orbs'));
  });
  const glowChk = $('chkNeonGlow');
  if (glowChk) glowChk.checked = neonGlow !== false;
}

function updateAvatars(username) {
  const safe = (username || 'Steve').replace(/[^a-zA-Z0-9_]/g, '') || 'Steve';
  const head = $('miniAvatar');
  const body = $('profileSkinImg');

  head.onerror = () => { head.src = FALLBACK_AVATAR; };
  head.src = `https://mc-heads.net/avatar/${encodeURIComponent(safe)}/64`;

  body.onerror = () => { body.src = FALLBACK_AVATAR; };
  body.src = `https://mc-heads.net/body/${encodeURIComponent(safe)}/140`;

  $('miniName').textContent = safe;
  $('profileSkinCaption').textContent = `Игрок: ${safe}`;
}

function renderJavaStatus() {
  const pill = $('javaStatusPill');
  const box = $('javaPathDisplay');
  if (state.javaInfo && state.javaInfo.major >= 21) {
    pill.textContent = `Java ${state.javaInfo.major} ✔`;
    pill.classList.remove('warn');
    box.textContent = `Java ${state.javaInfo.version} — ${state.javaInfo.path}`;
  } else if (state.javaInfo) {
    pill.textContent = `Нужна Java 21 (сейчас ${state.javaInfo.major})`;
    pill.classList.add('warn');
    box.textContent = `Найдена старая Java ${state.javaInfo.version} — ${state.javaInfo.path}`;
  } else {
    pill.textContent = 'Java 21 не найдена!';
    pill.classList.add('warn');
    box.textContent = 'Java 21 не найдена. Установите JDK 21 или укажите путь к java.exe';
  }
}

function renderMods() {
  const grid = $('modsGrid');
  grid.innerHTML = '';
  let activeCount = 0;

  for (const mod of state.curatedMods) {
    const enabled = mod.required || state.settings.enabledMods[mod.slug] !== false;
    if (enabled) activeCount++;

    const card = document.createElement('div');
    card.className = `mod-card glass ${enabled ? 'enabled' : ''}`;
    card.innerHTML = `
      <div>
        <div class="mod-head">
          <span class="mod-name">${mod.name}</span>
          <span class="mod-badge">${mod.badge}</span>
        </div>
        <div class="mod-desc">${mod.description}</div>
      </div>
      <label class="switch">
        <input type="checkbox" ${enabled ? 'checked' : ''} ${mod.required ? 'disabled' : ''} data-mod-slug="${mod.slug}" />
        <span class="switch-slider"></span>
      </label>
    `;
    const input = card.querySelector('input');
    input.addEventListener('change', async () => {
      state.settings.enabledMods[mod.slug] = input.checked;
      await persistSettings();
      renderMods();
      showToast(`${mod.name}: ${input.checked ? 'включён' : 'выключен'}`);
    });
    grid.appendChild(card);
  }

  $('modsCountBadge').textContent = String(activeCount);
  $('heroModsStat').textContent = `${activeCount} активно`;
}

function renderAllFields() {
  const s = state.settings;
  $('homeUsername').value = s.username;
  $('profileUsername').value = s.username;
  $('profileUuid').textContent = state.uuid;

  const slider = $('ramSlider');
  slider.max = String(state.sys.maxSelectableRamMb);
  slider.value = String(Math.min(state.sys.maxSelectableRamMb, Math.max(1536, s.ramMb)));
  $('ramValueLabel').textContent = `${slider.value} MB`;
  $('ramRecLabel').textContent = `Рекомендуемо: ${state.sys.recommendedRamMb} MB`;
  $('sysRamInfo').textContent = `Всего на ПК: ${state.sys.totalRamMb} MB • CPU: ${state.sys.cpuCores} потоков`;
  $('gameDirNote').textContent = `Папка клиента: ${state.sys.gameDir}`;

  $('chkAutoConnect').checked = Boolean(s.autoConnect);
  $('chkCloseOnLaunch').checked = Boolean(s.closeOnLaunch);
  $('chkFullscreen').checked = Boolean(s.fullscreen);
  $('selResolution').value = `${s.resolutionWidth}x${s.resolutionHeight}`;

  $('heroRamStat').textContent = `${s.ramMb} MB`;
  $('heroAutoStat').textContent = s.autoConnect ? 'ВКЛ' : 'ВЫКЛ';

  document.querySelectorAll('#jvmPresetRow .preset-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.preset === s.jvmPreset);
  });

  applyTheme(s.accentTheme);
  applyAppearance(s.bgStyle, s.neonGlow);
  updateAvatars(s.username);
  renderJavaStatus();
  renderMods();
  updateLaunchUi();
}

function updateLaunchUi() {
  const playBtn = $('btnPlay');
  const stopBtn = $('btnKillGame');
  const text = $('playBtnText');

  if (state.isLaunching) {
    playBtn.disabled = true;
    text.textContent = 'ЗАГРУЗКА...';
    stopBtn.classList.add('hidden');
  } else if (state.gameRunning) {
    playBtn.disabled = true;
    text.textContent = 'ИГРА ЗАПУЩЕНА';
    stopBtn.classList.remove('hidden');
  } else {
    playBtn.disabled = false;
    text.textContent = 'В БОЙ • ИГРАТЬ';
    stopBtn.classList.add('hidden');
  }
}

async function persistSettings() {
  const res = await window.boxLauncher.saveSettings(state.settings);
  state.settings = res.settings;
  state.uuid = res.uuid;
  $('profileUuid').textContent = state.uuid;
  $('heroRamStat').textContent = `${state.settings.ramMb} MB`;
  $('heroAutoStat').textContent = state.settings.autoConnect ? 'ВКЛ' : 'ВЫКЛ';
}

function switchTab(tabId) {
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tabId}`));
}

function bindEvents() {
  $('btnMinimize').addEventListener('click', () => window.boxLauncher.minimize());
  $('btnClose').addEventListener('click', () => window.boxLauncher.close());

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('sidebarProfileBtn').addEventListener('click', () => switchTab('profile'));

  $('btnOpenGameDir').addEventListener('click', () => window.boxLauncher.openFolder('game'));
  $('btnOpenPacksDir').addEventListener('click', () => window.boxLauncher.openFolder('resourcepacks'));
  $('btnOpenModsDir').addEventListener('click', () => window.boxLauncher.openFolder('mods'));

  // Copy IP button
  const copyIpBtn = $('btnCopyIp');
  if (copyIpBtn) {
    copyIpBtn.addEventListener('click', () => {
      navigator.clipboard.writeText('mc.ndze.com');
      showToast('IP скопирован: mc.ndze.com');
    });
  }

  // Username sync
  const syncNick = async (raw) => {
    const clean = raw.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'NdzePlayer';
    state.settings.username = clean;
    $('homeUsername').value = clean;
    $('profileUsername').value = clean;
    await persistSettings();
    updateAvatars(clean);
  };

  $('homeUsername').addEventListener('change', (e) => syncNick(e.target.value));
  $('btnSaveProfile').addEventListener('click', async () => {
    await syncNick($('profileUsername').value);
    showToast(`Профиль сохранён: ${state.settings.username}`);
  });

  // Max FPS Mods preset
  $('btnMaxFpsPreset').addEventListener('click', async () => {
    for (const m of state.curatedMods) state.settings.enabledMods[m.slug] = true;
    await persistSettings();
    renderMods();
    showToast('Включён полный FPS & PvP пак!');
  });

  // Settings controls
  $('ramSlider').addEventListener('input', (e) => {
    $('ramValueLabel').textContent = `${e.target.value} MB`;
  });
  $('ramSlider').addEventListener('change', async (e) => {
    state.settings.ramMb = Number(e.target.value);
    await persistSettings();
  });

  document.querySelectorAll('#jvmPresetRow .preset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.jvmPreset = btn.dataset.preset;
      document.querySelectorAll('#jvmPresetRow .preset-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      await persistSettings();
      showToast(`Профиль JVM: ${btn.querySelector('strong').textContent}`);
    });
  });

  $('chkAutoConnect').addEventListener('change', async (e) => {
    state.settings.autoConnect = e.target.checked;
    await persistSettings();
  });
  $('chkCloseOnLaunch').addEventListener('change', async (e) => {
    state.settings.closeOnLaunch = e.target.checked;
    await persistSettings();
  });
  $('chkFullscreen').addEventListener('change', async (e) => {
    state.settings.fullscreen = e.target.checked;
    await persistSettings();
  });
  $('selResolution').addEventListener('change', async (e) => {
    const [w, h] = e.target.value.split('x').map(Number);
    state.settings.resolutionWidth = w;
    state.settings.resolutionHeight = h;
    await persistSettings();
  });

  $('btnAutoJava').addEventListener('click', async () => {
    state.settings.javaPath = '';
    state.javaInfo = await window.boxLauncher.detectJava('');
    await persistSettings();
    renderJavaStatus();
    showToast(state.javaInfo ? `Найдена Java ${state.javaInfo.version}` : 'Java 21 не найдена');
  });

  $('btnBrowseJava').addEventListener('click', async () => {
    const info = await window.boxLauncher.browseJava();
    if (!info) return;
    state.javaInfo = info;
    state.settings.javaPath = info.path;
    await persistSettings();
    renderJavaStatus();
    showToast(`Выбрана Java ${info.version}`);
  });

  document.querySelectorAll('.theme-chip').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.accentTheme = btn.dataset.themePick;
      applyTheme(state.settings.accentTheme);
      await persistSettings();
      showToast(`Тема: ${btn.textContent.trim()}`);
    });
  });

  document.querySelectorAll('.bg-chip').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.settings.bgStyle = btn.dataset.bgPick;
      applyAppearance(state.settings.bgStyle, state.settings.neonGlow);
      await persistSettings();
    });
  });

  $('chkNeonGlow').addEventListener('change', async (e) => {
    state.settings.neonGlow = e.target.checked;
    applyAppearance(state.settings.bgStyle, state.settings.neonGlow);
    await persistSettings();
  });

  // Console controls
  $('btnClearLogs').addEventListener('click', () => {
    state.logs = [];
    $('consoleOutput').innerHTML = '';
  });
  $('btnCopyLogs').addEventListener('click', () => {
    navigator.clipboard.writeText(state.logs.join('\n'));
    showToast('Логи скопированы в буфер обмена');
  });

  // Play / Stop
  $('btnPlay').addEventListener('click', async () => {
    await syncNick($('homeUsername').value);
    await persistSettings();

    $('progressFill').style.width = '4%';
    $('progressStage').textContent = 'Подготовка запуска...';
    $('progressDetail').textContent = 'Проверка Java 21 и метаданных';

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

  // Auto-updater controls
  $('btnCheckUpdate').addEventListener('click', () => runUpdateCheck(true));
  $('btnInstallUpdate').addEventListener('click', async () => {
    if (!state.pendingUpdate || !state.pendingUpdate.downloadUrl) return;
    const btn = $('btnInstallUpdate');
    btn.disabled = true;
    btn.textContent = 'Загрузка 0%...';
    const res = await window.boxLauncher.downloadUpdate(
      state.pendingUpdate.downloadUrl,
      state.pendingUpdate.assetName
    );
    if (!res.ok) {
      btn.disabled = false;
      btn.textContent = '⬇ Обновить';
      showToast(`Ошибка обновления: ${res.error}`);
    }
  });

  window.boxLauncher.onUpdateProgress((p) => {
    const btn = $('btnInstallUpdate');
    btn.textContent = `Загрузка ${p.percent}%...`;
  });

  // IPC Stream listeners
  window.boxLauncher.onProgress((p) => {
    $('progressStage').textContent = p.stage || 'Загрузка...';
    $('progressDetail').textContent = p.detail || '';
    $('progressFill').style.width = `${Math.max(0, Math.min(100, p.percent || 0))}%`;
  });

  window.boxLauncher.onLog((line) => appendLog(line));

  window.boxLauncher.onState((st) => {
    state.isLaunching = Boolean(st.isLaunching);
    state.gameRunning = Boolean(st.gameRunning);
    updateLaunchUi();
    if (!st.isLaunching && !st.gameRunning && st.exitCode !== undefined) {
      $('progressStage').textContent = 'Готов к запуску Minecraft 1.21.4 Fabric';
      $('progressDetail').textContent = `Последняя сессия завершена (код ${st.exitCode})`;
      $('progressFill').style.width = '0%';
    }
  });
}

async function runUpdateCheck(manual = false) {
  const res = await window.boxLauncher.checkUpdate();
  if (res.ok && res.hasUpdate) {
    state.pendingUpdate = res;
    $('updateBannerText').textContent = `Доступна версия v${res.latestVersion} (у вас v${res.currentVersion})`;
    $('updateBanner').classList.remove('hidden');
    appendLog(`[Updater] Доступно обновление: v${res.latestVersion} (${res.assetName})`);
    if (manual) showToast(`Найдено обновление v${res.latestVersion}!`);
  } else if (manual) {
    if (res.ok) showToast(`У вас последняя версия (v${res.currentVersion})`);
    else showToast('Не удалось проверить обновления (нет релиза или сети)');
  }
}

async function bootstrap() {
  bindEvents();
  const data = await window.boxLauncher.init();
  state.settings = data.settings;
  state.sys = data.sys;
  state.javaInfo = data.javaInfo;
  state.curatedMods = data.curatedMods;
  state.uuid = data.uuid;
  state.appVersion = data.appVersion || '2.0.0';
  state.isLaunching = data.isLaunching;
  state.gameRunning = data.gameRunning;

  const verPill = $('appVersionPill');
  if (verPill) verPill.textContent = `v${state.appVersion} • 1.21.4 FABRIC`;

  renderAllFields();
  appendLog(`[Launcher] NDZE Box Launcher v${state.appVersion} готов к работе (сервер: mc.ndze.com).`);
  runUpdateCheck(false);
}

bootstrap();
