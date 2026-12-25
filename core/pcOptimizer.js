const fs = require('fs');
const os = require('os');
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

function detectGpuAsync() {
  if (cachedGpuInfo) return Promise.resolve(cachedGpuInfo);
  return new Promise((resolve) => {
    const psCmd = 'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress';
    execFile('powershell.exe', ['-NoProfile', '-Command', psCmd], {
      timeout: 5000,
      windowsHide: true
    }, (err, stdout) => {
      let gpus = [];
      if (!err && stdout) {
        try {
          const parsed = JSON.parse(stdout.trim());
          gpus = Array.isArray(parsed) ? parsed : [parsed];
        } catch {}
      }
      const names = gpus.map(g => String(g?.Name || '').trim()).filter(Boolean);
      // Prefer discrete GPU over Microsoft Basic / Intel integrated if multiple exist
      const discrete = names.find(n => /nvidia|rtx|gtx|rx\s*\d|radeon\s*rx|arc\s*a\d/i.test(n));
      const primaryName = discrete || names[0] || 'Встроенная видеокарта';
      const maxVramBytes = gpus.reduce((mx, g) => Math.max(mx, Number(g?.AdapterRAM) || 0), 0);

      cachedGpuInfo = {
        primaryName,
        allGpus: names,
        vramMb: maxVramBytes > 0 ? Math.round(maxVramBytes / (1024 * 1024)) : 0
      };
      resolve(cachedGpuInfo);
    });
  });
}

async function diagnosePc() {
  const totalRamMb = Math.floor(os.totalmem() / (1024 * 1024));
  const freeRamMb = Math.floor(os.freemem() / (1024 * 1024));
  const totalRamGb = Number((totalRamMb / 1024).toFixed(1));
  const freeRamGb = Number((freeRamMb / 1024).toFixed(1));
  const cpus = os.cpus() || [];
  const cpuCores = cpus.length || 2;
  const cpuModel = (cpus[0]?.model || 'Unknown CPU').replace(/\s+/g, ' ').trim();
  const cpuSpeedMhz = cpus[0]?.speed || 0;

  const gpu = await detectGpuAsync();
  const hasVulkanDll = fs.existsSync('C:\\Windows\\System32\\vulkan-1.dll');
  const gpuBlocksVulkan = NO_VULKAN_GPU_PATTERNS.some(re => re.test(gpu.primaryName));
  const vulkanSafe = hasVulkanDll && !gpuBlocksVulkan;
  const isWeakGpu = WEAK_GPU_PATTERNS.some(re => re.test(gpu.primaryName));

  // Score PC 0..100
  let score = 0;
  // RAM score (max 40)
  if (totalRamGb >= 15.5) score += 40;
  else if (totalRamGb >= 11.5) score += 32;
  else if (totalRamGb >= 7.0) score += 22;
  else if (totalRamGb >= 5.5) score += 14;
  else score += 6;

  // CPU score (max 30)
  if (cpuCores >= 12) score += 30;
  else if (cpuCores >= 8) score += 25;
  else if (cpuCores >= 6) score += 20;
  else if (cpuCores >= 4) score += 14;
  else score += 6;

  // GPU score (max 30)
  if (/rtx|rx\s*[6789]\d{3}|gtx\s*16|rx\s*5[67]00|arc\s*a[57]/i.test(gpu.primaryName)) score += 30;
  else if (/gtx|rx\s*[45]\d0|mx\d{3}|vega|iris\s*xe|radeon\(tm\)\s*graphics/i.test(gpu.primaryName)) score += 20;
  else if (!isWeakGpu && hasVulkanDll) score += 15;
  else score += 6;

  let tier = 'high';
  let tierLabel = 'Мощный ПК';
  let tierAdvice = 'Можно играть на высоких настройках с Vulkan API и 1080p.';
  let recommendPotato = false;

  if (score < 42 || totalRamGb < 6.5 || cpuCores <= 2 || isWeakGpu) {
    tier = 'weak';
    tierLabel = 'Слабый ПК';
    recommendPotato = true;
    tierAdvice = 'Рекомендуем включить «Режим Слабого ПК»: 6 чанков, минимум частиц, безопасный лимит ОЗУ и отключение тяжёлых эффектов (+80–150% FPS).';
  } else if (score < 70 || totalRamGb < 11) {
    tier = 'medium';
    tierLabel = 'Средний ПК';
    recommendPotato = totalRamGb < 8.0 && freeRamGb < 2.2;
    tierAdvice = 'Оптимально: 2560–3072 МБ ОЗУ, 8–10 чанков, VulkanMod и авто-сворачивание лаунчера.';
  }

  // Compute safe recommended settings for this exact PC
  let safeRamMb = 3072;
  if (totalRamGb <= 4.5) safeRamMb = 1536;
  else if (totalRamGb <= 6.5) safeRamMb = 2048;
  else if (totalRamGb <= 9.0) safeRamMb = 2560;
  else if (totalRamGb <= 13.0) safeRamMb = 3584;
  else safeRamMb = 4096;

  const warnings = [];
  if (totalRamGb <= 4.5) warnings.push('Мало ОЗУ (≤ 4 ГБ) — закройте браузер перед запуском игры.');
  else if (freeRamGb < 1.8) warnings.push(`Свободно мало ОЗУ (${freeRamGb} ГБ) — рекомендуется закрыть лишние программы.`);
  if (cpuCores <= 4) warnings.push(`Процессор на ${cpuCores} потока — включим оптимизацию тиков Lithium и дальность 6 чанков.`);
  if (!vulkanSafe) warnings.push('Видеокарта может не поддерживать Vulkan — автоматически выбран стабильный OpenGL (Sodium).');

  const recommendedProfile = {
    potatoMode: tier === 'weak',
    ramMb: safeRamMb,
    jvmPreset: tier === 'weak' ? 'low-ram' : 'pvp-g1gc',
    renderEngine: vulkanSafe ? 'vulkan' : 'opengl',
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
    tierAdvice,
    recommendPotato,
    warnings,
    hardware: {
      totalRamGb,
      freeRamGb,
      totalRamMb,
      cpuModel,
      cpuCores,
      cpuSpeedMhz,
      gpuName: gpu.primaryName,
      gpuVramMb: gpu.vramMb,
      hasVulkanDll,
      vulkanSafe
    },
    recommendedProfile
  };
}

module.exports = {
  diagnosePc
};
