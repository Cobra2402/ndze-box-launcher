const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 24 });
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 24 });

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const isHttps = url.startsWith('https');
    const client = isHttps ? https : http;
    const req = client.get(url, {
      agent: isHttps ? httpsAgent : httpAgent,
      headers: { 'User-Agent': 'NDZEBoxLauncher/2.1' },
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

function isQuickCached(filePath, expectedSize) {
  if (!fs.existsSync(filePath)) return false;
  try {
    const stat = fs.statSync(filePath);
    if (expectedSize) return stat.size === expectedSize;
    return stat.size > 0;
  } catch {
    return false;
  }
}

async function isFileValidStrict(filePath, expectedSha1, expectedSize) {
  if (!isQuickCached(filePath, expectedSize)) return false;
  if (!expectedSha1) return true;
  try {
    const actual = await sha1File(filePath);
    return actual.toLowerCase() === expectedSha1.toLowerCase();
  } catch {
    return false;
  }
}

function downloadFileOnce(url, destPath) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = destPath + '.tmp';
    const isHttps = url.startsWith('https');
    const client = isHttps ? https : http;

    const req = client.get(url, {
      agent: isHttps ? httpsAgent : httpAgent,
      headers: { 'User-Agent': 'NDZEBoxLauncher/2.1' },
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
          } catch {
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
  // Fast cache check (size match avoids hashing 1000+ files on every launch!)
  if (isQuickCached(task.dest, task.size)) {
    return false;
  }
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await downloadFileOnce(task.url, task.dest);
      if (task.sha1) {
        const ok = await isFileValidStrict(task.dest, task.sha1, task.size);
        if (!ok) throw new Error(`SHA1 mismatch for ${path.basename(task.dest)}`);
      }
      return true;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 350 * attempt));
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
    if (rule.os) {
      if (rule.os.name && rule.os.name !== 'windows') matches = false;
      if (rule.os.arch && rule.os.arch !== 'x64' && rule.os.arch !== 'x86_64') matches = false;
    }
    if (rule.features) matches = false;
    if (matches) allowed = rule.action === 'allow';
  }
  return allowed;
}

function isWrongArchNative(libName) {
  if (!libName) return false;
  const low = libName.toLowerCase();
  return low.endsWith(':natives-windows-arm64') || low.endsWith(':natives-windows-x86');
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

async function resolveMetadata(sharedDir, mcVersion = '1.21.4') {
  const versionDir = path.join(sharedDir, 'versions', mcVersion);
  fs.mkdirSync(versionDir, { recursive: true });
  const mcMetaPath = path.join(versionDir, `${mcVersion}.json`);
  const fabricMetaPath = path.join(versionDir, `fabric-${mcVersion}.json`);

  let mcMeta;
  if (fs.existsSync(mcMetaPath)) {
    mcMeta = JSON.parse(fs.readFileSync(mcMetaPath, 'utf8'));
  } else {
    const manifest = await fetchJson(MANIFEST_URL);
    const entry = manifest.versions.find(v => v.id === mcVersion);
    if (!entry) throw new Error(`Minecraft ${mcVersion} не найдена в манифесте Mojang`);
    mcMeta = await fetchJson(entry.url);
    fs.writeFileSync(mcMetaPath, JSON.stringify(mcMeta, null, 2), 'utf8');
  }

  let fabricMeta;
  if (fs.existsSync(fabricMetaPath)) {
    fabricMeta = JSON.parse(fs.readFileSync(fabricMetaPath, 'utf8'));
  } else {
    const loaders = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`);
    const stable = loaders.find(l => l.loader && l.loader.stable) || loaders[0];
    if (!stable) throw new Error(`Fabric Loader для ${mcVersion} не найден`);
    const loaderVersion = stable.loader.version;
    fabricMeta = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${loaderVersion}/profile/json`);
    fs.writeFileSync(fabricMetaPath, JSON.stringify(fabricMeta, null, 2), 'utf8');
  }

  return { mcMeta, fabricMeta };
}

async function ensureMinecraftAndFabric(sharedDir, mcVersion, onProgress) {
  const report = (stage, percent, detail) => {
    if (onProgress) onProgress({ stage, percent, detail });
  };

  report(`Проверка Minecraft ${mcVersion} + Fabric...`, 28, 'Метаданные');
  const { mcMeta, fabricMeta } = await resolveMetadata(sharedDir, mcVersion);

  const librariesDir = path.join(sharedDir, 'libraries');
  const assetsDir = path.join(sharedDir, 'assets');
  const nativesDir = path.join(sharedDir, 'versions', mcVersion, 'natives');
  fs.mkdirSync(librariesDir, { recursive: true });
  fs.mkdirSync(path.join(assetsDir, 'indexes'), { recursive: true });
  fs.mkdirSync(path.join(assetsDir, 'objects'), { recursive: true });
  fs.mkdirSync(nativesDir, { recursive: true });

  const classpathMap = new Map();
  const downloadTasks = [];

  for (const lib of (mcMeta.libraries || [])) {
    if (!ruleAllowsWindows(lib.rules)) continue;
    if (isWrongArchNative(lib.name)) continue;
    const artifact = lib.downloads && lib.downloads.artifact;
    if (artifact && artifact.url && artifact.path) {
      const dest = path.join(librariesDir, artifact.path);
      classpathMap.set(mavenGroupArtifactKey(lib.name), dest);
      if (!isQuickCached(dest, artifact.size)) {
        downloadTasks.push({ url: artifact.url, dest, sha1: artifact.sha1, size: artifact.size, label: path.basename(dest) });
      }
    }
  }

  for (const lib of (fabricMeta.libraries || [])) {
    if (!lib.name) continue;
    const rel = mavenToRelativePath(lib.name);
    const baseUrl = (lib.url || 'https://maven.fabricmc.net/').replace(/\/?$/, '/');
    const dest = path.join(librariesDir, rel);
    classpathMap.set(mavenGroupArtifactKey(lib.name), dest);
    if (!isQuickCached(dest, lib.size || null)) {
      downloadTasks.push({ url: baseUrl + rel, dest, sha1: lib.sha1 || null, size: lib.size || null, label: path.basename(dest) });
    }
  }

  const clientJarPath = path.join(sharedDir, 'versions', mcVersion, `${mcVersion}.jar`);
  if (!isQuickCached(clientJarPath, mcMeta.downloads.client.size)) {
    downloadTasks.push({
      url: mcMeta.downloads.client.url,
      dest: clientJarPath,
      sha1: mcMeta.downloads.client.sha1,
      size: mcMeta.downloads.client.size,
      label: `minecraft-${mcVersion}.jar`
    });
  }

  if (downloadTasks.length > 0) {
    report(`Загрузка библиотек ${mcVersion}...`, 32, `Файлов: ${downloadTasks.length}`);
    await runPool(downloadTasks, 12, (done, total, item) => {
      const pct = 32 + Math.floor((done / Math.max(1, total)) * 28);
      report(`Загрузка клиента ${mcVersion}...`, pct, `${done}/${total} • ${item.label}`);
    });
  }

  const assetIndexInfo = mcMeta.assetIndex;
  const assetIndexPath = path.join(assetsDir, 'indexes', `${assetIndexInfo.id}.json`);
  await downloadWithRetry({
    url: assetIndexInfo.url,
    dest: assetIndexPath,
    sha1: assetIndexInfo.sha1,
    size: assetIndexInfo.size
  });

  const assetIndex = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8'));
  const assetTasks = [];
  for (const [, obj] of Object.entries(assetIndex.objects || {})) {
    const prefix = obj.hash.substring(0, 2);
    const dest = path.join(assetsDir, 'objects', prefix, obj.hash);
    if (isQuickCached(dest, obj.size)) continue;
    assetTasks.push({
      url: `https://resources.download.minecraft.net/${prefix}/${obj.hash}`,
      dest,
      sha1: obj.hash,
      size: obj.size,
      label: obj.hash.substring(0, 8)
    });
  }

  if (assetTasks.length > 0) {
    report('Загрузка ресурсов игры...', 62, `Осталось: ${assetTasks.length}`);
    await runPool(assetTasks, 18, (done, total) => {
      if (done % 12 === 0 || done === total) {
        const pct = 62 + Math.floor((done / Math.max(1, total)) * 23);
        report('Загрузка ресурсов Minecraft...', pct, `${done}/${total} файлов`);
      }
    });
  } else {
    report(`Клиент ${mcVersion} в кэше`, 85, 'Мгновенный запуск');
  }

  const fabricJvmArgs = Array.isArray(fabricMeta.arguments?.jvm)
    ? fabricMeta.arguments.jvm.filter(a => typeof a === 'string')
    : [];

  return {
    mcVersion,
    requiredJavaMajor: mcMeta.javaVersion?.majorVersion || 21,
    fabricVersionId: fabricMeta.id,
    fabricJvmArgs,
    mainClass: fabricMeta.mainClass || 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    assetIndexId: assetIndexInfo.id,
    assetsDir,
    nativesDir,
    classpath: [...classpathMap.values(), clientJarPath]
  };
}

module.exports = {
  fetchJson,
  downloadWithRetry,
  resolveMetadata,
  ensureMinecraftAndFabric
};
