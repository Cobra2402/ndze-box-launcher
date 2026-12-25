const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { ensureJavaRuntime, toJavaw } = require('./javaFinder');
const { resolveMetadata, ensureMinecraftAndFabric } = require('./mojang');
const { syncMods } = require('./modrinth');
const { sanitizeVersion, ensureDirs } = require('./config');
const { ensureNdzeServerPinned } = require('./serversDat');
const { ensureMinimalVisualsPack, seedVulkanConfig } = require('./visuals');
const { refreshMicrosoftAccount, validateOrRefreshElyBy, ensureAuthlibInjector } = require('./externalAuth');

function offlineUuid(username) {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function seedFastOptionsIfMissing(gameDir) {
  const optPath = path.join(gameDir, 'options.txt');
  if (fs.existsSync(optPath)) return;
  // Universal safe FPS defaults across 1.21.4, 1.21.11, and 26.3
  const defaults = [
    'lang:ru_ru',
    'renderDistance:10',
    'simulationDistance:6',
    'maxFps:260',
    'enableVsync:false',
    'entityShadows:false',
    'bobView:false',
    'tutorialStep:none'
  ].join('\n') + '\n';
  try { fs.writeFileSync(optPath, defaults, 'utf8'); } catch {}
}

function buildJvmPresetArgs(preset, ramMb) {
  const minRam = Math.min(ramMb, 1024);
  if (preset === 'zgc') {
    return [
      `-Xms${minRam}M`,
      `-Xmx${ramMb}M`,
      '-XX:+UseZGC',
      '-XX:+UnlockExperimentalVMOptions'
    ];
  }
  if (preset === 'low-ram') {
    return [
      '-Xms512M',
      `-Xmx${ramMb}M`,
      '-XX:+UseG1GC',
      '-XX:MaxGCPauseMillis=40',
      '-XX:+DisableExplicitGC',
      '-XX:+UseStringDeduplication',
      '-XX:G1HeapRegionSize=4M'
    ];
  }
  return [
    `-Xms${minRam}M`,
    `-Xmx${ramMb}M`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=30',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=25',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1ReservePercent=15',
    '-XX:InitiatingHeapOccupancyPercent=20'
  ];
}

function buildLaunchArgs(settings, installInfo, gameDir, authContext = null) {
  const provider = authContext?.provider || 'local';
  const username = authContext?.username
    ? String(authContext.username).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'NdzePlayer'
    : ((settings.username || 'NdzePlayer').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'NdzePlayer');
  const uuid = authContext?.uuid || offlineUuid(username);
  const accessToken = authContext?.accessToken || '0';
  const userType = provider === 'microsoft' ? 'msa' : (provider === 'elyby' ? 'mojang' : 'legacy');
  const ramMb = Math.max(1536, Math.min(16384, Number(settings.ramMb) || 3072));

  const fabricJvm = Array.isArray(installInfo.fabricJvmArgs) ? installInfo.fabricJvmArgs : [];
  const authlibJvm = [];
  if (provider === 'elyby' && installInfo.authlibInjector?.jarPath) {
    authlibJvm.push(`-javaagent:${installInfo.authlibInjector.jarPath}=ely.by`);
    if (installInfo.authlibInjector.prefetchedB64) {
      authlibJvm.push(`-Dauthlibinjector.yggdrasil.prefetched=${installInfo.authlibInjector.prefetchedB64}`);
    }
  }

  const jvmArgs = [
    ...buildJvmPresetArgs(settings.jvmPreset, ramMb),
    ...authlibJvm,
    ...fabricJvm,
    '-Dfile.encoding=UTF-8',
    `-Djava.library.path=${installInfo.nativesDir}`,
    '-Dminecraft.launcher.brand=NDZELauncher',
    '-Dminecraft.launcher.version=3.0.0',
    '-cp',
    installInfo.classpath.join(path.delimiter),
    installInfo.mainClass
  ];

  const gameArgs = [
    '--username', username,
    '--version', installInfo.fabricVersionId || installInfo.mcVersion,
    '--gameDir', gameDir,
    '--assetsDir', installInfo.assetsDir,
    '--assetIndex', installInfo.assetIndexId,
    '--uuid', uuid,
    '--accessToken', accessToken,
    '--userType', userType,
    '--versionType', 'NDZE Vulkan',
    '--width', String(settings.resolutionWidth || 1280),
    '--height', String(settings.resolutionHeight || 720)
  ];

  if (settings.fullscreen) gameArgs.push('--fullscreen');

  if (settings.autoConnect !== false) {
    const host = (settings.serverHost && settings.serverHost !== 'localhost') ? settings.serverHost : 'mc.ndze.com';
    const port = Number(settings.serverPort) || 25565;
    gameArgs.push('--quickPlayMultiplayer', `${host}:${port}`);
  }

  return { username, uuid, args: [...jvmArgs, ...gameArgs] };
}

async function prepareAndLaunch({ appDataRoot, sharedDir, runtimesDir, settings, authContext, onAuthRefresh, onProgress, onLog, onExit }) {
  const mcVersion = sanitizeVersion(settings.selectedVersion);
  const gameDir = ensureDirs(mcVersion);
  seedFastOptionsIfMissing(gameDir);

  // Refresh official Microsoft / Ely.by session tokens before launching Minecraft
  let liveAuth = authContext ? { ...authContext } : null;
  if (liveAuth && liveAuth.provider === 'microsoft') {
    if (!liveAuth.accessToken || Date.now() >= (Number(liveAuth.expiresAt) || 0)) {
      if (onProgress) onProgress({ stage: 'Обновление токена Microsoft...', percent: 1, detail: 'Xbox Live / Minecraft Services' });
      if (onLog) onLog('[Auth] Обновление официальной сессии Microsoft...');
      liveAuth = await refreshMicrosoftAccount(liveAuth.refreshToken);
      if (onAuthRefresh) onAuthRefresh(liveAuth);
      if (onLog) onLog(`[Auth] Лицензия Microsoft подтверждена: ${liveAuth.username}`);
    }
  } else if (liveAuth && liveAuth.provider === 'elyby') {
    if (onProgress) onProgress({ stage: 'Проверка сессии Ely.by...', percent: 1, detail: 'authserver.ely.by' });
    liveAuth = await validateOrRefreshElyBy(liveAuth);
    if (onAuthRefresh) onAuthRefresh(liveAuth);
    if (onLog) onLog(`[Auth] Сессия Ely.by подтверждена: ${liveAuth.username}`);
  }
  try {
    const pin = ensureNdzeServerPinned(gameDir, settings.serverHost || 'mc.ndze.com', settings.serverPort || 25565);
    if (onLog) onLog(`[Launcher] Сервер mc.ndze.com закреплён в «Сетевой игре» (иконка: ${pin.hasIcon ? 'да' : 'нет'})`);
  } catch (err) {
    if (onLog) onLog(`[WARN] Не удалось обновить servers.dat: ${err.message}`);
  }

  try {
    const vis = ensureMinimalVisualsPack(gameDir, settings);
    if (onLog) onLog(`[Launcher] Минималистичные визуалы NDZE: ${vis.enabled ? `активны (${vis.entriesCount} текстур)` : 'выкл'}`);
  } catch (err) {
    if (onLog) onLog(`[WARN] Ошибка генерации визуалов: ${err.message}`);
  }

  if (onProgress) onProgress({ stage: `Подготовка ${mcVersion}...`, percent: 2, detail: 'Проверка требований Java' });
  const { mcMeta } = await resolveMetadata(sharedDir, mcVersion);
  const requiredJava = mcMeta.javaVersion?.majorVersion || 21;

  const javaInfo = await ensureJavaRuntime(requiredJava, settings.javaPath, runtimesDir, onProgress, onLog);
  if (onLog) onLog(`[Launcher] Версия: ${mcVersion} Fabric | Java ${javaInfo.version} (${javaInfo.path})`);

  const installInfo = await ensureMinecraftAndFabric(sharedDir, mcVersion, onProgress);

  // Download & attach official authlib-injector.jar when launching with Ely.by account
  if (liveAuth && liveAuth.provider === 'elyby') {
    installInfo.authlibInjector = await ensureAuthlibInjector(sharedDir, onProgress, onLog);
    if (onLog) onLog('[Ely.by] Подключён authlib-injector (=ely.by) для официальной авторизации и скинов.');
  }

  const modRes = await syncMods(
    appDataRoot,
    gameDir,
    mcVersion,
    settings.enabledMods || {},
    settings.renderEngine || 'vulkan',
    onProgress,
    onLog
  );
  if (modRes.effectiveEngine === 'vulkan') {
    seedVulkanConfig(gameDir, Boolean(settings.potatoMode));
  }
  if (settings.potatoMode && onLog) {
    onLog('[Launcher] ⚡ Активен Режим Слабого ПК: 6 чанков, минимум частиц, без теней/AO, Low-RAM GC!');
  }

  if (onProgress) {
    onProgress({ stage: `Запуск Minecraft ${mcVersion}...`, percent: 100, detail: 'Открытие окна игры' });
  }

  const { username, args } = buildLaunchArgs(settings, installInfo, gameDir, liveAuth);
  const execBin = toJavaw(javaInfo.path);
  const provLabel = liveAuth?.provider === 'microsoft' ? 'Microsoft (Лицензия)' : (liveAuth?.provider === 'elyby' ? 'Ely.by (authlib-injector)' : 'NDZE Локальный');
  if (onLog) {
    onLog(`[Launcher] Игрок: ${username} [${provLabel}] | Сервер: ${settings.autoConnect !== false ? `${settings.serverHost || 'mc.ndze.com'}:${settings.serverPort || 25565}` : 'меню'}`);
  }

  const child = spawn(execBin, args, {
    cwd: gameDir,
    detached: false,
    windowsHide: false
  });

  // Boost Minecraft process priority to AboveNormal on Windows for smoother PvP frame times
  if (settings.highPriority !== false && Number.isInteger(child.pid) && child.pid > 0) {
    const safePid = child.pid;
    setTimeout(() => {
      execFile('powershell.exe', [
        '-NoProfile', '-Command',
        `try { (Get-Process -Id ${safePid} -ErrorAction Stop).PriorityClass = 'AboveNormal' } catch {}`
      ], { windowsHide: true, timeout: 4000 }, () => {});
    }, 2500);
    if (onLog) onLog('[Launcher] Приоритет процесса игры повышен (AboveNormal) для стабильного FPS.');
  }

  child.stdout.on('data', (chunk) => {
    if (onLog) onLog(chunk.toString('utf8').trimEnd());
  });
  child.stderr.on('data', (chunk) => {
    if (onLog) onLog(chunk.toString('utf8').trimEnd());
  });

  let exitFired = false;
  const finishOnce = (code, msg) => {
    if (exitFired) return;
    exitFired = true;
    if (onLog && msg) onLog(msg);
    if (onExit) onExit(code);
  };

  child.on('close', (code) => {
    finishOnce(code, `[Launcher] Игра (${mcVersion}) завершена с кодом: ${code}`);
  });
  child.on('error', (err) => {
    finishOnce(-1, `[Launcher] Ошибка запуска: ${err.message}`);
  });

  return child;
}

module.exports = {
  offlineUuid,
  buildLaunchArgs,
  prepareAndLaunch
};
