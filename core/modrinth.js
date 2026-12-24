const fs = require('fs');
const path = require('path');
const { fetchJson, downloadWithRetry } = require('./mojang');

const CURATED_MODS = [
  {
    slug: 'fabric-api',
    name: 'Fabric API',
    badge: 'ОБЯЗАТЕЛЬНО',
    required: true,
    description: 'Базовая библиотека Fabric для работы FPS и PvP-модов.'
  },
  {
    slug: 'sodium',
    name: 'Sodium',
    badge: '+300% FPS',
    required: false,
    description: 'Движок рендеринга для максимального и стабильного FPS.'
  },
  {
    slug: 'lithium',
    name: 'Lithium',
    badge: 'ОПТИМИЗАЦИЯ',
    required: false,
    description: 'Ускоряет физику и тики клиента без изменения PvP.'
  },
  {
    slug: 'ferrite-core',
    name: 'FerriteCore',
    badge: '-45% RAM',
    required: false,
    description: 'Снижает потребление памяти и убирает микрофризы.'
  },
  {
    slug: 'immediatelyfast',
    name: 'ImmediatelyFast',
    badge: 'HUD & ENTITIES',
    required: false,
    description: 'Ускоряет отрисовку игроков, текста и интерфейса.'
  },
  {
    slug: 'entityculling',
    name: 'EntityCulling',
    badge: 'PVP BOOST',
    required: false,
    description: 'Не тратит FPS на скрытых за стенами игроков.'
  },
  {
    slug: 'modmenu',
    name: 'Mod Menu',
    badge: 'МЕНЮ',
    required: false,
    description: 'Удобная настройка модов прямо внутри игры.'
  },
  {
    slug: 'appleskin',
    name: 'AppleSkin',
    badge: 'PVP HUD',
    required: false,
    description: 'Показывает насыщение от золотых яблок и еды.'
  }
];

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

async function syncMods(appDataRoot, gameDir, mcVersion, enabledModsMap, onProgress, onLog) {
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

  const desired = CURATED_MODS.filter(m => m.required || enabledModsMap[m.slug] !== false);
  const desiredSlugs = new Set(desired.map(m => m.slug));

  for (const [slug, info] of Object.entries(previousManaged)) {
    if (!desiredSlugs.has(slug) && info && info.filename) {
      const target = path.join(modsDir, info.filename);
      try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch {}
    }
  }

  const nextManaged = {};
  for (let i = 0; i < desired.length; i++) {
    const mod = desired[i];
    const pct = 86 + Math.floor(((i + 1) / Math.max(1, desired.length)) * 12);
    if (onProgress) {
      onProgress({
        stage: `Синхронизация FPS-модов (${mcVersion})...`,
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
  return nextManaged;
}

module.exports = {
  CURATED_MODS,
  resolveLatestModVersion,
  syncMods
};
