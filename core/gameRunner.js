const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const { findBestJava, toJavaw } = require('./javaFinder');
const { ensureMinecraftAndFabric } = require('./mojang');
const { syncMods } = require('./modrinth');

function offlineUuid(username) {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30; // version 3
  hash[8] = (hash[8] & 0x3f) | 0x80; // IETF variant
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function buildJvmPresetArgs(preset, ramMb) {
  const minRam = Math.min(ramMb, 1024);
  if (preset === 'zgc') {
    return [
      `-Xms${minRam}M`,
      `-Xmx${ramMb}M`,
      '-XX:+UseZGC',
      '-XX:+ZGenerational',
      '-XX:+UnlockExperimentalVMOptions'
    ];
  }
  if (preset === 'low-ram') {
    return [
      `-Xms512M`,
      `-Xmx${ramMb}M`,
      '-XX:+UseG1GC',
      '-XX:MaxGCPauseMillis=50',
      '-XX:+UnlockExperimentalVMOptions'
    ];
  }
  // Default: pvp-g1gc (ultra smooth frame times for BoxPvP)
  return [
    `-Xms${minRam}M`,
    `-Xmx${ramMb}M`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=35',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:G1NewSizePercent=25',
    '-XX:G1MaxNewSizePercent=40',
    '-XX:G1ReservePercent=15',
    '-XX:InitiatingHeapOccupancyPercent=20'
  ];
}

function buildLaunchArgs(settings, installInfo, gameDir) {
  const username = (settings.username || 'NdzePlayer').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'NdzePlayer';
  const uuid = offlineUuid(username);
  const ramMb = Math.max(1536, Math.min(16384, Number(settings.ramMb) || 3072));

  const jvmArgs = [
    ...buildJvmPresetArgs(settings.jvmPreset, ramMb),
    '-Dfile.encoding=UTF-8',
    `-Djava.library.path=${installInfo.nativesDir}`,
    '-Dminecraft.launcher.brand=NDZEBoxLauncher',
    '-Dminecraft.launcher.version=2.0.0',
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
    '--accessToken', '0',
    '--userType', 'legacy',
    '--versionType', 'NDZE Box',
    '--width', String(settings.resolutionWidth || 1280),
    '--height', String(settings.resolutionHeight || 720)
  ];

  if (settings.fullscreen) {
    gameArgs.push('--fullscreen');
  }

  if (settings.autoConnect !== false) {
    const host = (settings.serverHost && settings.serverHost !== 'localhost') ? settings.serverHost : 'mc.ndze.com';
    const port = Number(settings.serverPort) || 25565;
    gameArgs.push('--quickPlayMultiplayer', `${host}:${port}`);
  }

  return { username, uuid, args: [...jvmArgs, ...gameArgs] };
}

async function prepareAndLaunch({ appDataRoot, gameDir, settings, onProgress, onLog, onExit }) {
  const javaInfo = findBestJava(settings.javaPath);
  if (!javaInfo) {
    throw new Error('Java 21 не найдена на ПК! Установите Java 21 (Adoptium / Oracle JDK 21) или укажите путь в настройках.');
  }
  if (javaInfo.major < 21) {
    throw new Error(`Найдена Java ${javaInfo.version}, но для Minecraft 1.21.4 требуется Java 21 или новее.`);
  }

  if (onLog) onLog(`[Launcher] Используется Java ${javaInfo.version}: ${javaInfo.path}`);

  const installInfo = await ensureMinecraftAndFabric(gameDir, onProgress);
  await syncMods(appDataRoot, gameDir, settings.enabledMods || {}, onProgress);

  if (onProgress) {
    onProgress({ stage: 'Запуск Minecraft 1.21.4 (Fabric)...', percent: 100, detail: 'Открытие окна игры' });
  }

  const { username, args } = buildLaunchArgs(settings, installInfo, gameDir);
  const execBin = toJavaw(javaInfo.path);
  if (onLog) {
    onLog(`[Launcher] Игрок: ${username} | Авто-вход: ${settings.autoConnect ? `${settings.serverHost}:${settings.serverPort}` : 'выкл'}`);
    onLog(`[Launcher] Запуск: ${execBin}`);
  }

  const child = spawn(execBin, args, {
    cwd: gameDir,
    detached: false,
    windowsHide: false
  });

  child.stdout.on('data', (chunk) => {
    if (onLog) onLog(chunk.toString('utf8').trimEnd());
  });
  child.stderr.on('data', (chunk) => {
    if (onLog) onLog(chunk.toString('utf8').trimEnd());
  });
  child.on('close', (code) => {
    if (onLog) onLog(`[Launcher] Игра завершена с кодом: ${code}`);
    if (onExit) onExit(code);
  });
  child.on('error', (err) => {
    if (onLog) onLog(`[Launcher] Ошибка запуска процесса: ${err.message}`);
    if (onExit) onExit(-1);
  });

  return child;
}

module.exports = {
  offlineUuid,
  buildLaunchArgs,
  prepareAndLaunch
};
