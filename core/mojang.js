const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');

const MC_VERSION = '1.21.4';
const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FABRIC_LOADER_URL = `https://meta.fabricmc.net/v2/versions/loader/${MC_VERSION}`;

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, {
      headers: { 'User-Agent': 'BoxPvPLauncher/2.0' },
      timeout: 20000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchJson(res.headers.location));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout: ${url}`)); });
  });
}

function sha1File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1');
    const stream = fs.createReadStream(filePath);
    stream.on('data', d => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function isFileValid(filePath, expectedSha1, expectedSize) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const stat = fs.statSync(filePath);
    if (expectedSize && stat.size !== expectedSize) return false;
    if (expectedSha1) {
      const actual = await sha1File(filePath);
      return actual.toLowerCase() === expectedSha1.toLowerCase();
    }
    return stat.size > 0;
  } catch {
    return false;
  }
}

function downloadFileOnce(url, destPath) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = destPath + '.tmp';
    const client = url.startsWith('https') ? https : http;

    const req = client.get(url, {
      headers: { 'User-Agent': 'BoxPvPLauncher/2.0' },
      timeout: 30000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(downloadFileOnce(res.headers.location, destPath));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} downloading ${url}`));
      }
      const file = fs.createWriteStream(tmpPath);
      res.pipe(file);
      file.on('finish', () => {
        file.close(() => {
          try {
            fs.renameSync(tmpPath, destPath);
            resolve();
          } catch (err) {
            try { fs.copyFileSync(tmpPath, destPath); fs.unlinkSync(tmpPath); resolve(); }
            catch (e2) { reject(e2); }
          }
        });
      });
      file.on('error', (err) => {
        try { fs.unlinkSync(tmpPath); } catch {}
        reject(err);
      });
    });

    req.on('error', (err) => {
      try { fs.unlinkSync(tmpPath); } catch {}
      reject(err);
    });
    req.on('timeout', () => {
      req.destroy();
      try { fs.unlinkSync(tmpPath); } catch {}
      reject(new Error(`Timeout downloading ${url}`));
    });
  });
}

async function downloadWithRetry(task, retries = 3) {
  if (await isFileValid(task.dest, task.sha1, task.size)) {
    return false; // already cached
  }
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await downloadFileOnce(task.url, task.dest);
      if (task.sha1) {
        const ok = await isFileValid(task.dest, task.sha1, task.size);
        if (!ok) throw new Error(`SHA1 mismatch for ${path.basename(task.dest)}`);
      }
      return true;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 400 * attempt));
      }
    }
  }
  throw lastErr;
}

async function runPool(tasks, concurrency, onStep) {
  let index = 0;
  let completed = 0;
  const total = tasks.length;

  async function worker() {
    while (true) {
      const i = index++;
      if (i >= total) break;
      await downloadWithRetry(tasks[i]);
      completed++;
      if (onStep) onStep(completed, total, tasks[i]);
    }
  }

  const workers = [];
  const count = Math.min(concurrency, Math.max(1, total));
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);
}

function ruleAllowsWindows(rules) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    let matches = true;
    if (rule.os && rule.os.name && rule.os.name !== 'windows') {
      matches = false;
    }
    if (rule.features) {
      matches = false;
    }
    if (matches) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

function mavenToRelativePath(name) {
  const parts = name.split(':');
  const group = parts[0].replace(/\./g, '/');
  const artifact = parts[1];
  const version = parts[2];
  const classifier = parts[3] ? `-${parts[3]}` : '';
  return `${group}/${artifact}/${version}/${artifact}-${version}${classifier}.jar`;
}

function mavenGroupArtifactKey(name) {
  const parts = name.split(':');
  const classifier = parts[3] ? `:${parts[3]}` : '';
  return `${parts[0]}:${parts[1]}${classifier}`;
}

async function resolveMetadata(gameDir) {
  const versionDir = path.join(gameDir, 'versions', MC_VERSION);
  fs.mkdirSync(versionDir, { recursive: true });
  const mcMetaPath = path.join(versionDir, `${MC_VERSION}.json`);
  const fabricMetaPath = path.join(versionDir, `fabric-${MC_VERSION}.json`);

  let mcMeta;
  if (fs.existsSync(mcMetaPath)) {
    mcMeta = JSON.parse(fs.readFileSync(mcMetaPath, 'utf8'));
  } else {
    const manifest = await fetchJson(MANIFEST_URL);
    const entry = manifest.versions.find(v => v.id === MC_VERSION);
    if (!entry) throw new Error(`Minecraft ${MC_VERSION} not found in Mojang manifest`);
    mcMeta = await fetchJson(entry.url);
    fs.writeFileSync(mcMetaPath, JSON.stringify(mcMeta, null, 2), 'utf8');
  }

  let fabricMeta;
  if (fs.existsSync(fabricMetaPath)) {
    fabricMeta = JSON.parse(fs.readFileSync(fabricMetaPath, 'utf8'));
  } else {
    const loaders = await fetchJson(FABRIC_LOADER_URL);
    const stable = loaders.find(l => l.loader && l.loader.stable) || loaders[0];
    if (!stable) throw new Error(`No Fabric loader found for ${MC_VERSION}`);
    const loaderVersion = stable.loader.version;
    fabricMeta = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${MC_VERSION}/${loaderVersion}/profile/json`);
    fs.writeFileSync(fabricMetaPath, JSON.stringify(fabricMeta, null, 2), 'utf8');
  }

  return { mcMeta, fabricMeta };
}

async function ensureMinecraftAndFabric(gameDir, onProgress) {
  const report = (stage, percent, detail) => {
    if (onProgress) onProgress({ stage, percent, detail });
  };

  report('Проверка версий Minecraft 1.21.4 + Fabric...', 5, 'Загрузка метаданных');
  const { mcMeta, fabricMeta } = await resolveMetadata(gameDir);

  const librariesDir = path.join(gameDir, 'libraries');
  const assetsDir = path.join(gameDir, 'assets');
  const nativesDir = path.join(gameDir, 'versions', MC_VERSION, 'natives');
  fs.mkdirSync(librariesDir, { recursive: true });
  fs.mkdirSync(path.join(assetsDir, 'indexes'), { recursive: true });
  fs.mkdirSync(path.join(assetsDir, 'objects'), { recursive: true });
  fs.mkdirSync(nativesDir, { recursive: true });

  // 1. Collect Libraries (deduplicating by group:artifact, Fabric overrides Mojang!)
  const classpathMap = new Map();
  const downloadTasks = [];

  for (const lib of (mcMeta.libraries || [])) {
    if (!ruleAllowsWindows(lib.rules)) continue;
    const artifact = lib.downloads && lib.downloads.artifact;
    if (artifact && artifact.url && artifact.path) {
      const dest = path.join(librariesDir, artifact.path);
      const key = mavenGroupArtifactKey(lib.name);
      classpathMap.set(key, dest);
      downloadTasks.push({
        url: artifact.url,
        dest,
        sha1: artifact.sha1,
        size: artifact.size,
        label: path.basename(dest)
      });
    }
  }

  for (const lib of (fabricMeta.libraries || [])) {
    if (!lib.name) continue;
    const rel = mavenToRelativePath(lib.name);
    const baseUrl = (lib.url || 'https://maven.fabricmc.net/').replace(/\/?$/, '/');
    const dest = path.join(librariesDir, rel);
    const key = mavenGroupArtifactKey(lib.name);
    classpathMap.set(key, dest);
    downloadTasks.push({
      url: baseUrl + rel,
      dest,
      sha1: lib.sha1 || null,
      size: lib.size || null,
      label: path.basename(dest)
    });
  }

  // 2. Client JAR
  const clientJarPath = path.join(gameDir, 'versions', MC_VERSION, `${MC_VERSION}.jar`);
  downloadTasks.push({
    url: mcMeta.downloads.client.url,
    dest: clientJarPath,
    sha1: mcMeta.downloads.client.sha1,
    size: mcMeta.downloads.client.size,
    label: `minecraft-${MC_VERSION}.jar`
  });

  report('Загрузка клиента и библиотек Fabric...', 12, `Файлов: ${downloadTasks.length}`);
  await runPool(downloadTasks, 10, (done, total, item) => {
    const pct = 12 + Math.floor((done / Math.max(1, total)) * 38);
    report('Загрузка клиента и библиотек...', pct, `${done}/${total} • ${item.label}`);
  });

  // 3. Asset Index & Objects
  const assetIndexInfo = mcMeta.assetIndex;
  const assetIndexPath = path.join(assetsDir, 'indexes', `${assetIndexInfo.id}.json`);
  await downloadWithRetry({
    url: assetIndexInfo.url,
    dest: assetIndexPath,
    sha1: assetIndexInfo.sha1,
    size: assetIndexInfo.size
  });

  const assetIndex = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8'));
  const assetEntries = Object.entries(assetIndex.objects || {});
  const assetTasks = [];
  for (const [, obj] of assetEntries) {
    const prefix = obj.hash.substring(0, 2);
    const dest = path.join(assetsDir, 'objects', prefix, obj.hash);
    // Quick size check before adding to pool to make cached launches nearly instant
    if (fs.existsSync(dest)) {
      try {
        if (fs.statSync(dest).size === obj.size) continue;
      } catch {}
    }
    assetTasks.push({
      url: `https://resources.download.minecraft.net/${prefix}/${obj.hash}`,
      dest,
      sha1: obj.hash,
      size: obj.size,
      label: obj.hash.substring(0, 8)
    });
  }

  if (assetTasks.length > 0) {
    report('Загрузка ресурсов игры (звуки, языки)...', 52, `Осталось: ${assetTasks.length}`);
    await runPool(assetTasks, 16, (done, total) => {
      const pct = 52 + Math.floor((done / Math.max(1, total)) * 33);
      if (done % 10 === 0 || done === total) {
        report('Загрузка ресурсов Minecraft...', pct, `${done}/${total} файлов`);
      }
    });
  } else {
    report('Ресурсы Minecraft проверены!', 85, 'Все файлы в кэше');
  }

  const classpath = [...classpathMap.values(), clientJarPath];
  return {
    mcVersion: MC_VERSION,
    fabricVersionId: fabricMeta.id,
    mainClass: fabricMeta.mainClass || 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    assetIndexId: assetIndexInfo.id,
    assetsDir,
    nativesDir,
    classpath
  };
}

module.exports = {
  MC_VERSION,
  fetchJson,
  downloadWithRetry,
  resolveMetadata,
  ensureMinecraftAndFabric
};
