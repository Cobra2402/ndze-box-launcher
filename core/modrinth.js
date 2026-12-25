const fs = require('fs');
const path = require('path');
const { fetchJson, downloadWithRetry } = require('./mojang');

// Versions officially supported by VulkanMod on Modrinth right now
const VULKAN_SUPPORTED_VERSIONS = new Set(['1.21.4', '1.21.11']);

// OpenGL-only mods that MUST NOT load alongside VulkanMod (prevents instant startup crashes!)
const OPENGL_ONLY_SLUGS = new Set(['sodium', 'immediatelyfast']);

const CURATED_MODS = [
  {
    slug: 'fabric-api',
    name: 'Fabric API',
    badge: 'ОБЯЗАТЕЛЬНО',
    required: true,
    engine: 'all',
    description: 'Базовая библиотека Fabric для работы всех модов.'
  },
  {
    slug: 'vulkanmod',
    name: 'VulkanMod',
    badge: 'VULKAN API',
    required: false,
    engine: 'vulkan',
    description: 'Заменяет OpenGL на Vulkan API — максимальный FPS и плавность кадра (1.21.4 / 1.21.11).'
  },
  {
    slug: 'sodium',
    name: 'Sodium',
    badge: 'OPENGL FPS',
    required: false,
    engine: 'opengl',
    description: 'Альтернативный OpenGL-рендерер (используется в режиме OpenGL или на 26.3).'
  },
  {
    slug: 'lithium',
    name: 'Lithium',
    badge: 'ОПТИМИЗАЦИЯ',
    required: false,
    engine: 'all',
    description: 'Ускоряет физику и тики клиента без изменения PvP.'
  },
  {
    slug: 'ferrite-core',
    name: 'FerriteCore',
    badge: '-45% RAM',
    required: false,
    engine: 'all',
    description: 'Снижает потребление оперативной памяти и убирает микрофризы.'
  },
  {
    slug: 'immediatelyfast',
    name: 'ImmediatelyFast',
    badge: 'OPENGL HUD',
    required: false,
    engine: 'opengl',
    description: 'Ускоряет HUD и сущности в режиме OpenGL (авто-отключается в Vulkan).'
  },
  {
    slug: 'entityculling',
    name: 'EntityCulling',
    badge: 'PVP BOOST',
    required: false,
    engine: 'all',
    description: 'Не тратит FPS на скрытых за стенами игроков.'
  },
  {
    slug: 'badoptimizations',
    name: 'BadOptimizations',
    badge: '0 ФРИЗОВ',
    required: false,
    engine: 'all',
    description: 'Убирает микрофризы, лишний свет/телеметрию и ускоряет рендер на всех ПК.'
  },
  {
    slug: 'krypton',
    name: 'Krypton',
    badge: 'СЕТЬ & PVP',
    required: false,
    engine: 'all',
    description: 'Оптимизирует сетевой стек Netty — меньше лагов и плавнее PvP-удары.'
  },
  {
    slug: 'dynamic-fps',
    name: 'Dynamic FPS',
    badge: 'ЭКОНОМИЯ CPU',
    required: false,
    engine: 'all',
    description: 'Снижает нагрузку на ПК до нуля, когда игра свёрнута.'
  },
  {
    slug: 'modmenu',
    name: 'Mod Menu',
    badge: 'МЕНЮ',
    required: false,
    engine: 'all',
    description: 'Удобная настройка модов прямо внутри игры.'
  },
  {
    slug: 'appleskin',
    name: 'AppleSkin',
    badge: 'PVP HUD',
    required: false,
    engine: 'all',
    description: 'Показывает насыщение от золотых яблок и еды.'
  }
];

function isVulkanSupportedForVersion(mcVersion) {
  return VULKAN_SUPPORTED_VERSIONS.has(mcVersion);
}

async function resolveLatestModVersion(slug, mcVersion = '1.21.4') {
  const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version?loaders=%5B%22fabric%22%5D&game_versions=%5B%22${encodeURIComponent(mcVersion)}%22%5D`;
  const versions = await fetchJson(url);
  if (!Array.isArray(versions) || versions.length === 0) {
    throw new Error(`Modrinth: нет версии ${mcVersion} Fabric для ${slug}`);
  }
  const chosen = versions.find(v => v.version_type === 'release') || versions[0];
  const file = (chosen.files || []).find(f => f.primary) || chosen.files[0];
  if (!file) throw new Error(`Modrinth: нет файла у ${slug}`);

  return {
    slug,
    versionNumber: chosen.version_number,
    filename: file.filename,
    url: file.url,
    sha1: file.hashes?.sha1 || null,
    size: file.size || null
  };
}

async function syncMods(appDataRoot, gameDir, mcVersion, enabledModsMap, renderEngine, onProgress, onLog) {
  const modsDir = path.join(gameDir, 'mods');
  const cacheDir = path.join(appDataRoot, 'mod-cache', mcVersion);
  const manifestPath = path.join(modsDir, '.ndze-managed.json');
  fs.mkdirSync(modsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  let previousManaged = {};
  try {
    if (fs.existsSync(manifestPath)) {
      previousManaged = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    }
  } catch {
    previousManaged = {};
  }

  // Determine effective render engine for this Minecraft version
  const wantVulkan = renderEngine !== 'opengl';
  const useVulkan = wantVulkan && isVulkanSupportedForVersion(mcVersion);
  if (wantVulkan && !useVulkan && onLog) {
    onLog(`[Launcher] VulkanMod пока не вышел для ${mcVersion} — автоматически включён Sodium (OpenGL) без конфликтов.`);
  } else if (useVulkan && onLog) {
    onLog(`[Launcher] Рендерер: Vulkan API (VulkanMod) для ${mcVersion}. OpenGL-моды (Sodium/ImmediatelyFast) автоматически отключены.`);
  }

  const desired = CURATED_MODS.filter(m => {
    if (m.required) return true;
    if (useVulkan) {
      if (m.slug === 'vulkanmod') return true;
      if (OPENGL_ONLY_SLUGS.has(m.slug)) return false;
      return enabledModsMap[m.slug] !== false;
    } else {
      if (m.slug === 'vulkanmod') return false;
      return enabledModsMap[m.slug] !== false;
    }
  });

  const desiredSlugs = new Set(desired.map(m => m.slug));

  // Remove disabled or conflicting managed mods cleanly (never leaves Sodium alongside VulkanMod!)
  for (const [slug, info] of Object.entries(previousManaged)) {
    if (!desiredSlugs.has(slug) && info && info.filename) {
      const target = path.join(modsDir, info.filename);
      try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch {}
    }
  }

  // Extra safety sweep: remove any leftover sodium/immediatelyfast jars if Vulkan is active, or vulkanmod if OpenGL is active
  try {
    for (const f of fs.readdirSync(modsDir)) {
      const low = f.toLowerCase();
      if (!low.endsWith('.jar')) continue;
      if (useVulkan && (low.startsWith('sodium-') || low.startsWith('immediatelyfast-'))) {
        try { fs.unlinkSync(path.join(modsDir, f)); } catch {}
      }
      if (!useVulkan && low.startsWith('vulkanmod')) {
        try { fs.unlinkSync(path.join(modsDir, f)); } catch {}
      }
    }
  } catch {}

  const nextManaged = {};
  for (let i = 0; i < desired.length; i++) {
    const mod = desired[i];
    const pct = 86 + Math.floor(((i + 1) / Math.max(1, desired.length)) * 12);
    if (onProgress) {
      onProgress({
        stage: `Синхронизация модов (${useVulkan ? 'Vulkan' : 'OpenGL'} • ${mcVersion})...`,
        percent: pct,
        detail: `${mod.name} (${i + 1}/${desired.length})`
      });
    }

    const prev = previousManaged[mod.slug];
    if (prev && prev.filename && fs.existsSync(path.join(modsDir, prev.filename))) {
      nextManaged[mod.slug] = prev;
      continue;
    }

    try {
      const resolved = await resolveLatestModVersion(mod.slug, mcVersion);
      const cacheFile = path.join(cacheDir, resolved.filename);
      await downloadWithRetry({
        url: resolved.url,
        dest: cacheFile,
        sha1: resolved.sha1,
        size: resolved.size
      });

      if (prev && prev.filename && prev.filename !== resolved.filename) {
        try { fs.unlinkSync(path.join(modsDir, prev.filename)); } catch {}
      }
      fs.copyFileSync(cacheFile, path.join(modsDir, resolved.filename));
      nextManaged[mod.slug] = { filename: resolved.filename, versionNumber: resolved.versionNumber };
    } catch (err) {
      if (mod.required) throw err;
      if (onLog) onLog(`[WARN] Мод ${mod.name} пропущен для ${mcVersion}: ${err.message}`);
    }
  }

  fs.writeFileSync(manifestPath, JSON.stringify(nextManaged, null, 2), 'utf8');
  return { managed: nextManaged, effectiveEngine: useVulkan ? 'vulkan' : 'opengl' };
}

module.exports = {
  CURATED_MODS,
  VULKAN_SUPPORTED_VERSIONS,
  isVulkanSupportedForVersion,
  resolveLatestModVersion,
  syncMods
};
