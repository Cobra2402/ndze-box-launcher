const fs = require('fs');
const path = require('path');
const { MC_VERSION, fetchJson, downloadWithRetry } = require('./mojang');

const CURATED_MODS = [
  {
    slug: 'fabric-api',
    name: 'Fabric API',
    category: 'Ядро',
    badge: 'ОБЯЗАТЕЛЬНО',
    required: true,
    description: 'Базовая библиотека Fabric для работы всех FPS и PvP-модов.'
  },
  {
    slug: 'sodium',
    name: 'Sodium',
    category: 'FPS Буст',
    badge: '+300% FPS',
    required: false,
    description: 'Лучший движок рендеринга Minecraft: стабильный высокий FPS даже в замесах.'
  },
  {
    slug: 'lithium',
    name: 'Lithium',
    category: 'FPS Буст',
    badge: 'ОПТИМИЗАЦИЯ',
    required: false,
    description: 'Ускоряет физику, тики мира и работу клиента без изменения механик PvP.'
  },
  {
    slug: 'ferrite-core',
    name: 'FerriteCore',
    category: 'Память',
    badge: '-45% RAM',
    required: false,
    description: 'Резко снижает потребление оперативной памяти и убирает микрофризы.'
  },
  {
    slug: 'immediatelyfast',
    name: 'ImmediatelyFast',
    category: 'FPS Буст',
    badge: 'HUD & ENTITIES',
    required: false,
    description: 'Ускоряет отрисовку игроков, сундуков, голограмм, текста и интерфейса.'
  },
  {
    slug: 'entityculling',
    name: 'EntityCulling',
    category: 'FPS Буст',
    badge: 'PVP BOOST',
    required: false,
    description: 'Не рендерит игроков и таблички за стенами — огромный прирост FPS на спавне.'
  },
  {
    slug: 'modmenu',
    name: 'Mod Menu',
    category: 'Утилита',
    badge: 'МЕНЮ МОДОВ',
    required: false,
    description: 'Удобное меню настройки всех установленных модов прямо внутри игры.'
  },
  {
    slug: 'appleskin',
    name: 'AppleSkin',
    category: 'PvP HUD',
    badge: 'PVP HUD',
    required: false,
    description: 'Показывает насыщение и восстановление голода от золотых яблок и еды.'
  }
];

async function resolveLatestModVersion(slug) {
  const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(slug)}/version?loaders=%5B%22fabric%22%5D&game_versions=%5B%22${MC_VERSION}%22%5D`;
  const versions = await fetchJson(url);
  if (!Array.isArray(versions) || versions.length === 0) {
    throw new Error(`Modrinth: не найдена версия 1.21.4 Fabric для ${slug}`);
  }
  const chosen = versions.find(v => v.version_type === 'release') || versions[0];
  const file = (chosen.files || []).find(f => f.primary) || chosen.files[0];
  if (!file) throw new Error(`Modrinth: нет файла у версии ${slug}`);

  return {
    slug,
    versionNumber: chosen.version_number,
    filename: file.filename,
    url: file.url,
    sha1: file.hashes?.sha1 || null,
    size: file.size || null
  };
}

async function syncMods(appDataRoot, gameDir, enabledModsMap, onProgress) {
  const modsDir = path.join(gameDir, 'mods');
  const cacheDir = path.join(appDataRoot, 'mod-cache', MC_VERSION);
  const manifestPath = path.join(modsDir, '.boxpvp-managed.json');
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

  // Remove disabled managed mods cleanly (never touches user's own extra jars)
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
        stage: 'Синхронизация FPS & PvP модов...',
        percent: pct,
        detail: `${mod.name} (${i + 1}/${desired.length})`
      });
    }

    // Reuse previously cached metadata if jar already exists in mods/
    const prev = previousManaged[mod.slug];
    if (prev && prev.filename && fs.existsSync(path.join(modsDir, prev.filename))) {
      nextManaged[mod.slug] = prev;
      continue;
    }

    const resolved = await resolveLatestModVersion(mod.slug);
    const cacheFile = path.join(cacheDir, resolved.filename);
    await downloadWithRetry({
      url: resolved.url,
      dest: cacheFile,
      sha1: resolved.sha1,
      size: resolved.size
    });

    // Remove old version if filename changed
    if (prev && prev.filename && prev.filename !== resolved.filename) {
      try { fs.unlinkSync(path.join(modsDir, prev.filename)); } catch {}
    }

    fs.copyFileSync(cacheFile, path.join(modsDir, resolved.filename));
    nextManaged[mod.slug] = {
      filename: resolved.filename,
      versionNumber: resolved.versionNumber
    };
  }

  fs.writeFileSync(manifestPath, JSON.stringify(nextManaged, null, 2), 'utf8');
  return nextManaged;
}

module.exports = {
  CURATED_MODS,
  resolveLatestModVersion,
  syncMods
};
