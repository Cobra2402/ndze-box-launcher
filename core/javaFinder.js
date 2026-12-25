const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFileSync, spawnSync } = require('child_process');

function probeJava(execPath) {
  try {
    if (!execPath || typeof execPath !== 'string' || !fs.existsSync(execPath)) return null;
    // Security: strictly allow only java.exe or javaw.exe binaries
    const base = path.basename(execPath).toLowerCase();
    if (base !== 'java.exe' && base !== 'javaw.exe') return null;
    const res = spawnSync(execPath, ['-version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
      windowsHide: true
    });
    const text = `${res.stdout || ''}\n${res.stderr || ''}`;
    return parseJavaOutput(execPath, text);
  } catch {
    return null;
  }
}

function parseJavaOutput(execPath, text) {
  const m = text.match(/version "(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  let major = parseInt(m[1], 10);
  if (major === 1 && m[2]) major = parseInt(m[2], 10);
  const fullMatch = text.match(/version "([^"]+)"/);
  return {
    path: execPath,
    major,
    version: fullMatch ? fullMatch[1] : String(major)
  };
}

function findJavaInDirRecursive(dir, maxDepth = 3) {
  if (!dir || !fs.existsSync(dir) || maxDepth < 0) return null;
  const direct = path.join(dir, 'bin', 'java.exe');
  if (fs.existsSync(direct)) return direct;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const hit = findJavaInDirRecursive(path.join(dir, entry.name), maxDepth - 1);
        if (hit) return hit;
      }
    }
  } catch {}
  return null;
}

function collectCandidatePaths(runtimesDir = '') {
  const candidates = new Set();

  // Check managed runtimes first
  if (runtimesDir && fs.existsSync(runtimesDir)) {
    try {
      for (const entry of fs.readdirSync(runtimesDir)) {
        const hit = findJavaInDirRecursive(path.join(runtimesDir, entry), 2);
        if (hit) candidates.add(hit);
      }
    } catch {}
  }

  // Check PATH via where.exe
  try {
    const whereOut = execFileSync('where', ['java.exe'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
    whereOut.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach(p => candidates.add(p));
  } catch {}

  if (process.env.JAVA_HOME) {
    candidates.add(path.join(process.env.JAVA_HOME, 'bin', 'java.exe'));
  }

  const roots = [
    'C:\\Program Files\\Java',
    'C:\\Program Files\\Eclipse Adoptium',
    'C:\\Program Files\\Microsoft',
    'C:\\Program Files\\Zulu',
    'C:\\Program Files\\BellSoft',
    'C:\\Program Files\\Amazon Corretto'
  ];

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root)) {
        const p = path.join(root, entry, 'bin', 'java.exe');
        if (fs.existsSync(p)) candidates.add(p);
      }
    } catch {}
  }

  return Array.from(candidates);
}

const javaCache = new Map();

function clearJavaCache() {
  javaCache.clear();
}

function findBestJava(preferredPath = '', requiredMajor = 21, runtimesDir = '', forceRefresh = false) {
  const cacheKey = `${preferredPath}|${requiredMajor}|${runtimesDir}`;
  if (!forceRefresh && javaCache.has(cacheKey)) {
    return javaCache.get(cacheKey);
  }

  if (preferredPath) {
    const info = probeJava(preferredPath);
    if (info && info.major >= requiredMajor) {
      javaCache.set(cacheKey, info);
      return info;
    }
  }

  const found = [];
  for (const cand of collectCandidatePaths(runtimesDir)) {
    const info = probeJava(cand);
    if (info) found.push(info);
  }

  found.sort((a, b) => {
    const aOk = a.major >= requiredMajor ? 1 : 0;
    const bOk = b.major >= requiredMajor ? 1 : 0;
    if (aOk !== bOk) return bOk - aOk;
    const aExact = a.major === requiredMajor ? 1 : 0;
    const bExact = b.major === requiredMajor ? 1 : 0;
    if (aExact !== bExact) return bExact - aExact;
    if (a.major !== b.major) return b.major - a.major;
    const aReal = a.path.toLowerCase().includes('javapath') ? 0 : 1;
    const bReal = b.path.toLowerCase().includes('javapath') ? 0 : 1;
    return bReal - aReal;
  });

  const best = found[0] || null;
  javaCache.set(cacheKey, best);
  return best;
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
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
      res.on('data', c => { data += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout fetching Adoptium metadata')); });
  });
}

function downloadStream(url, destPath, onPercent) {
  return new Promise((resolve, reject) => {
    const tmpPath = destPath + '.tmp';
    const doGet = (u, depth = 0) => {
      if (depth > 8) return reject(new Error('Too many redirects'));
      const req = https.get(u, {
        headers: { 'User-Agent': 'NDZEBoxLauncher/2.1' },
        timeout: 120000
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return doGet(res.headers.location, depth + 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} downloading Java runtime`));
        }
        const total = parseInt(res.headers['content-length'] || '0', 10);
        let got = 0;
        const out = fs.createWriteStream(tmpPath);
        res.on('data', chunk => {
          got += chunk.length;
          if (onPercent && total > 0) onPercent(Math.min(100, Math.floor((got / total) * 100)));
        });
        res.pipe(out);
        out.on('finish', () => out.close(() => {
          try { fs.renameSync(tmpPath, destPath); resolve(); }
          catch { fs.copyFileSync(tmpPath, destPath); try { fs.unlinkSync(tmpPath); } catch {} resolve(); }
        }));
        out.on('error', (err) => { try { fs.unlinkSync(tmpPath); } catch {} reject(err); });
      });
      req.on('error', (err) => { try { fs.unlinkSync(tmpPath); } catch {} reject(err); });
      req.on('timeout', () => { req.destroy(); try { fs.unlinkSync(tmpPath); } catch {} reject(new Error('Java download timeout')); });
    };
    doGet(url);
  });
}

async function ensureJavaRuntime(requiredMajor, preferredPath, runtimesDir, onProgress, onLog) {
  const existing = findBestJava(preferredPath, requiredMajor, runtimesDir);
  if (existing && existing.major >= requiredMajor) {
    return existing;
  }

  const targetDir = path.join(runtimesDir, `java-${requiredMajor}`);
  fs.mkdirSync(targetDir, { recursive: true });

  if (onLog) onLog(`[Launcher] Java ${requiredMajor} не найдена — загрузка Temurin JRE ${requiredMajor}...`);
  if (onProgress) onProgress({ stage: `Установка Java ${requiredMajor}...`, percent: 3, detail: 'Запрос Adoptium API' });

  const apiUrl = `https://api.adoptium.net/v3/assets/latest/${requiredMajor}/hotspot?architecture=x64&image_type=jre&os=windows`;
  const assets = await fetchJson(apiUrl);
  const pkg = assets?.[0]?.binary?.package;
  if (!pkg || !pkg.link) {
    throw new Error(`Не удалось найти Java ${requiredMajor} JRE на сервере Adoptium.`);
  }

  const zipPath = path.join(runtimesDir, `temurin-${requiredMajor}.zip`);
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await downloadStream(pkg.link, zipPath, (pct) => {
        if (onProgress) {
          onProgress({
            stage: `Загрузка Java ${requiredMajor} JRE...`,
            percent: Math.max(4, Math.floor(pct * 0.25)),
            detail: `${pct}% (${Math.round((pkg.size || 0) / (1024 * 1024))} МБ)`
          });
        }
      });
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await new Promise(r => setTimeout(r, 1000 * attempt));
    }
  }
  if (lastErr) throw lastErr;

  if (onProgress) onProgress({ stage: `Распаковка Java ${requiredMajor}...`, percent: 26, detail: 'Подождите пару секунд' });
  let ext = spawnSync('tar', ['-xf', zipPath, '-C', targetDir], { windowsHide: true, encoding: 'utf8' });
  if (ext.status !== 0) {
    // Fallback to PowerShell Expand-Archive
    ext = spawnSync('powershell', [
      '-NoProfile', '-Command',
      `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${targetDir.replace(/'/g, "''")}' -Force`
    ], { windowsHide: true, encoding: 'utf8' });
  }
  try { fs.unlinkSync(zipPath); } catch {}
  if (ext.status !== 0) {
    throw new Error(`Ошибка распаковки Java ${requiredMajor}: ${ext.stderr || ext.stdout}`);
  }

  const javaExe = findJavaInDirRecursive(targetDir, 3);
  const probed = probeJava(javaExe);
  if (!probed || probed.major < requiredMajor) {
    throw new Error(`Установленная Java ${requiredMajor} не прошла проверку.`);
  }
  clearJavaCache();
  if (onLog) onLog(`[Launcher] Java ${probed.version} успешно установлена!`);
  return probed;
}

function toJavaw(javaExePath) {
  if (!javaExePath) return javaExePath;
  const javaw = javaExePath.replace(/java\.exe$/i, 'javaw.exe');
  return fs.existsSync(javaw) ? javaw : javaExePath;
}

module.exports = {
  probeJava,
  clearJavaCache,
  findBestJava,
  ensureJavaRuntime,
  toJavaw
};
