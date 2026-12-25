const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const { execFile } = require('child_process');

const WEAK_GPU_PATTERNS = [
  /microsoft basic/i,
  /intel\(r\)\s*(hd|gma)\s*graphics\s*(2000|3000|4000|4400|4600|5000|510|515|520|530|5500|610|620)?$/i,
  /intel\(r\)\s*uhd\s*graphics\s*(600|605|610|620|630)/i,
  /radeon\s*hd\s*[2-7]\d{3}/i,
  /geforce\s*(gt\s*[2-7]\d0|210|610|710|730|820m|920m)/i,
  /vmware|virtualbox|qemu|parsec/i
];

const NO_VULKAN_GPU_PATTERNS = [
  /microsoft basic/i,
  /intel\(r\)\s*(hd|gma)\s*graphics\s*(2000|3000|4000|4400|4600|5000)?$/i,
  /radeon\s*hd\s*[2-6]\d{3}/i,
  /geforce\s*(210|610|710|gt\s*[2-6]\d0)/i,
  /vmware|virtualbox/i
];

let cachedGpuInfo = null;

function runPsJson(psCommand) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', psCommand], {
      timeout: 6000,
      windowsHide: true
    }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      try { resolve(JSON.parse(stdout.trim())); }
      catch { resolve(null); }
    });
  });
}

async function detectGpuAsync() {
  if (cachedGpuInfo) return cachedGpuInfo;
  const raw = await runPsJson('Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress');
  const gpus = raw ? (Array.isArray(raw) ? raw : [raw]) : [];
  const names = gpus.map(g => String(g?.Name || '').trim()).filter(Boolean);
  const discrete = names.find(n => /nvidia|rtx|gtx|rx\s*\d|radeon\s*rx|arc\s*a\d/i.test(n));
  const primaryName = discrete || names[0] || 'Встроенная видеокарта';
  const maxVramBytes = gpus.reduce((mx, g) => Math.max(mx, Number(g?.AdapterRAM) || 0), 0);
  cachedGpuInfo = {
    primaryName,
    allGpus: names,
    vramMb: maxVramBytes > 0 ? Math.round(maxVramBytes / (1024 * 1024)) : 0
  };
  return cachedGpuInfo;
}

async function getDiskAndTopProcs() {
  const cmd = `
    $d = Get-PSDrive -Name C -ErrorAction SilentlyContinue;
    $freeGb = if ($d) { [math]::Round($d.Free / 1GB, 1) } else { 0 };
    $procs = Get-Process -ErrorAction SilentlyContinue | Group-Object ProcessName | ForEach-Object {
      [PSCustomObject]@{ name = $_.Name; mb = [math]::Round((($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB), 0) }
    } | Sort-Object mb -Descending | Select-Object -First 4;
    [PSCustomObject]@{ diskFreeGb = $freeGb; topProcs = $procs } | ConvertTo-Json -Compress
  `;
  const data = await runPsJson(cmd);
  return {
    diskFreeGb: Number(data?.diskFreeGb) || 0,
    topProcesses: Array.isArray(data?.topProcs) ? data.topProcs : (data?.topProcs ? [data.topProcs] : [])
  };
}

function tcpPingMs(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (ms) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch {}
      resolve(ms);
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => finish(Math.max(1, Date.now() - start)));
    sock.on('timeout', () => finish(null));
    sock.on('error', () => finish(null));
  });
}

async function diagnosePc(javaInfo = null) {
  const totalRamMb = Math.floor(os.totalmem() / (1024 * 1024));
  const freeRamMb = Math.floor(os.freemem() / (1024 * 1024));
  const totalRamGb = Number((totalRamMb / 1024).toFixed(1));
  const freeRamGb = Number((freeRamMb / 1024).toFixed(1));
  const cpus = os.cpus() || [];
  const cpuCores = cpus.length || 2;
  const cpuModel = (cpus[0]?.model || 'Unknown CPU').replace(/\s+/g, ' ').trim();
  const cpuSpeedMhz = cpus[0]?.speed || 0;

  const [gpu, sysExtra, serverPingMs] = await Promise.all([
    detectGpuAsync(),
    getDiskAndTopProcs(),
    tcpPingMs('mc.ndze.com', 25565, 2200)
  ]);
  const netPingMs = serverPingMs !== null ? serverPingMs : await tcpPingMs('1.1.1.1', 443, 2000);

  const hasVulkanDll = fs.existsSync('C:\\Windows\\System32\\vulkan-1.dll');
  const gpuBlocksVulkan = NO_VULKAN_GPU_PATTERNS.some(re => re.test(gpu.primaryName));
  const vulkanSafe = hasVulkanDll && !gpuBlocksVulkan;
  const isWeakGpu = WEAK_GPU_PATTERNS.some(re => re.test(gpu.primaryName));

  // Score PC 0..100
  let score = 0;
  if (totalRamGb >= 15.5) score += 40;
  else if (totalRamGb >= 11.5) score += 32;
  else if (totalRamGb >= 7.0) score += 22;
  else if (totalRamGb >= 5.5) score += 14;
  else score += 6;

  if (cpuCores >= 12) score += 30;
  else if (cpuCores >= 8) score += 25;
  else if (cpuCores >= 6) score += 20;
  else if (cpuCores >= 4) score += 14;
  else score += 6;

  if (/rtx|rx\s*[6789]\d{3}|gtx\s*16|rx\s*5[67]00|arc\s*a[57]/i.test(gpu.primaryName)) score += 30;
  else if (/gtx|rx\s*[45]\d0|mx\d{3}|vega|iris\s*xe|radeon\(tm\)\s*graphics|radeon\(tm\)\s*6/i.test(gpu.primaryName)) score += 20;
  else if (!isWeakGpu && hasVulkanDll) score += 15;
  else score += 6;

  let tier = 'high';
  let tierLabel = 'Мощный ПК';
  let estimatedFps = '280–500+ FPS';
  let recommendPotato = false;
  let tierAdvice = 'ПК отлично тянет Vulkan API, 10–12 чанков и Full HD без просадок.';

  if (score < 42 || totalRamGb < 6.5 || cpuCores <= 2 || isWeakGpu) {
    tier = 'weak';
    tierLabel = 'Слабый ПК';
    estimatedFps = '90–170 FPS (с оптимизацией)';
    recommendPotato = true;
    tierAdvice = 'Твоему ПК нужен «Режим Слабого ПК»: 6 чанков, минимум частиц, Low-RAM GC и отключение лишних фоновых программ.';
  } else if (score < 70 || totalRamGb < 11) {
    tier = 'medium';
    tierLabel = 'Средний ПК';
    estimatedFps = '160–320 FPS (Vulkan)';
    recommendPotato = freeRamGb < 1.8 && totalRamGb < 8.5;
    tierAdvice = 'Твоему ПК идеально подойдёт режим «Баланс»: 2560 МБ ОЗУ, Vulkan API, BadOptimizations + Krypton + 8 чанков.';
  }

  let safeRamMb = 3072;
  if (totalRamGb <= 4.5) safeRamMb = 1536;
  else if (totalRamGb <= 6.5) safeRamMb = 2048;
  else if (totalRamGb <= 9.0) safeRamMb = 2560;
  else if (totalRamGb <= 13.0) safeRamMb = 3584;
  else safeRamMb = 4096;

  const warnings = [];
  const actionPlan = [];

  if (totalRamGb <= 6.5) {
    warnings.push(`Мало ОЗУ (${totalRamGb} ГБ) — ставим безопасный лимит ${safeRamMb} МБ и FerriteCore.`);
    actionPlan.push(`Выделить ровно ${safeRamMb} МБ ОЗУ + Low-RAM GC (чтобы Windows не фризила)`);
  } else if (freeRamGb < 2.2) {
    warnings.push(`Сейчас свободно всего ${freeRamGb} ГБ ОЗУ — закрой браузер/лишние программы перед PvP.`);
    actionPlan.push(`Закрыть тяжёлые фоновые программы (сейчас свободно ${freeRamGb} ГБ ОЗУ)`);
  } else {
    actionPlan.push(`Выделить ${safeRamMb} МБ ОЗУ — оптимально для ${totalRamGb} ГБ на ПК`);
  }

  if (vulkanSafe) {
    actionPlan.push('Использовать Vulkan API (VulkanMod) + BadOptimizations + Lithium + Krypton');
  } else {
    warnings.push('Видеокарта не поддерживает Vulkan — автоматически выбран стабильный OpenGL (Sodium).');
    actionPlan.push('Использовать стабильный OpenGL (Sodium + ImmediatelyFast) без вылетов Vulkan');
  }

  if (tier === 'weak') {
    actionPlan.push('Включить Режим Слабого ПК: 6 чанков, 0 теней/AO, минимум частиц, 1024×600');
  } else {
    actionPlan.push('Включить приоритет игры (AboveNormal) + авто-сворачивание лаунчера');
  }

  if (sysExtra.diskFreeGb > 0 && sysExtra.diskFreeGb < 4) {
    warnings.push(`Мало места на диске C: (${sysExtra.diskFreeGb} ГБ) — нажми «Очистить кэш/логи».`);
  }

  const checklist = [
    {
      id: 'cpu',
      title: 'Процессор (CPU)',
      value: `${cpuCores} потоков • ${cpuModel.slice(0, 32)}`,
      status: cpuCores >= 8 ? 'ok' : (cpuCores >= 4 ? 'warn' : 'bad'),
      hint: cpuCores <= 4 ? 'Включим Lithium + BadOptimizations + приоритет AboveNormal' : 'Отлично подходит для PvP и высокой дальности'
    },
    {
      id: 'ram',
      title: 'Оперативная память',
      value: `${totalRamGb} ГБ (свободно ${freeRamGb} ГБ)`,
      status: (totalRamGb >= 8 && freeRamGb >= 2.2) ? 'ok' : (freeRamGb < 1.6 || totalRamGb < 6 ? 'bad' : 'warn'),
      hint: freeRamGb < 2.0 ? 'Мало свободной ОЗУ сейчас — закрой лишние вкладки браузера' : `Безопасный лимит для игры: ${safeRamMb} МБ`
    },
    {
      id: 'gpu',
      title: 'Видеокарта и Vulkan',
      value: `${gpu.primaryName.slice(0, 30)}`,
      status: vulkanSafe && !isWeakGpu ? 'ok' : (vulkanSafe ? 'warn' : 'bad'),
      hint: vulkanSafe ? 'Vulkan API поддерживается — максимальный FPS через VulkanMod' : 'Старая графика — автоматически переключим на OpenGL (Sodium)'
    },
    {
      id: 'disk',
      title: 'Диск C:',
      value: sysExtra.diskFreeGb > 0 ? `Свободно ${sysExtra.diskFreeGb} ГБ` : 'Проверено',
      status: sysExtra.diskFreeGb === 0 || sysExtra.diskFreeGb >= 6 ? 'ok' : (sysExtra.diskFreeGb >= 3 ? 'warn' : 'bad'),
      hint: sysExtra.diskFreeGb > 0 && sysExtra.diskFreeGb < 4 ? 'Освободи место или очисти логи кнопкой ниже' : 'Достаточно места для кэша всех 3 версий'
    },
    {
      id: 'net',
      title: 'Сеть / Пинг',
      value: serverPingMs !== null ? `mc.ndze.com: ${serverPingMs} мс` : (netPingMs !== null ? `Интернет: ${netPingMs} мс` : 'Нет ответа'),
      status: (netPingMs !== null && netPingMs < 90) ? 'ok' : (netPingMs !== null && netPingMs < 180 ? 'warn' : 'bad'),
      hint: netPingMs !== null ? 'Мод Krypton оптимизирует пакеты в PvP' : 'Проверь подключение к интернету'
    },
    {
      id: 'java',
      title: 'Java Runtime',
      value: javaInfo ? `Java ${javaInfo.version}` : 'Авто-установка 21 / 25',
      status: javaInfo && javaInfo.major >= 21 ? 'ok' : 'warn',
      hint: 'Для 1.21.4/1.21.11 нужна Java 21, для 26.3 Java 25 скачается сама'
    }
  ];

  const recommendedProfile = {
    potatoMode: tier === 'weak',
    ramMb: safeRamMb,
    jvmPreset: tier === 'weak' ? 'low-ram' : 'pvp-g1gc',
    renderEngine: vulkanSafe ? 'vulkan' : 'opengl',
    highPriority: true,
    closeOnLaunch: true,
    resolutionWidth: tier === 'weak' ? 1024 : 1280,
    resolutionHeight: tier === 'weak' ? 600 : 720,
    fullscreen: false,
    bgStyle: tier === 'weak' ? 'clean' : undefined,
    neonGlow: tier === 'weak' ? false : undefined,
    renderDistance: tier === 'weak' ? 6 : (tier === 'medium' ? 8 : 12)
  };

  return {
    score,
    tier,
    tierLabel,
    estimatedFps,
    tierAdvice,
    recommendPotato,
    warnings,
    actionPlan,
    checklist,
    topProcesses: sysExtra.topProcesses,
    hardware: {
      totalRamGb,
      freeRamGb,
      totalRamMb,
      diskFreeGb: sysExtra.diskFreeGb,
      cpuModel,
      cpuCores,
      cpuSpeedMhz,
      gpuName: gpu.primaryName,
      gpuVramMb: gpu.vramMb,
      hasVulkanDll,
      vulkanSafe,
      netPingMs
    },
    recommendedProfile
  };
}

function cleanTempAndLogs(appDataRoot) {
  let freedBytes = 0;
  let removedFiles = 0;
  const instancesDir = path.join(appDataRoot, 'instances');

  const removeIfFile = (p) => {
    try {
      const st = fs.statSync(p);
      if (st.isFile()) {
        freedBytes += st.size;
        fs.unlinkSync(p);
        removedFiles++;
      }
    } catch {}
  };

  // Clear old compressed logs (.log.gz) and crash reports safely without touching saves/mods/screenshots
  if (fs.existsSync(instancesDir)) {
    for (const ver of fs.readdirSync(instancesDir)) {
      const logsDir = path.join(instancesDir, ver, 'logs');
      if (fs.existsSync(logsDir)) {
        for (const f of fs.readdirSync(logsDir)) {
          if (f.endsWith('.gz') || f.endsWith('.log') || f.endsWith('.tmp')) {
            removeIfFile(path.join(logsDir, f));
          }
        }
      }
      const crashDir = path.join(instancesDir, ver, 'crash-reports');
      if (fs.existsSync(crashDir)) {
        for (const f of fs.readdirSync(crashDir)) removeIfFile(path.join(crashDir, f));
      }
    }
  }
  removeIfFile(path.join(appDataRoot, 'launcher.log'));

  return {
    removedFiles,
    freedMb: Number((freedBytes / (1024 * 1024)).toFixed(2))
  };
}

module.exports = {
  diagnosePc,
  cleanTempAndLogs
};
