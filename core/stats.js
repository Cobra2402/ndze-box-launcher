const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');
const { APP_DATA_ROOT, INSTANCES_DIR } = require('./config');

const STATS_PATH = path.join(APP_DATA_ROOT, 'stats.json');

const DEFAULT_STATS = {
  totalPlaySeconds: 0,
  launchCount: 0,
  lastPlayedAt: null,
  versionCounts: {}
};

function loadStats() {
  fs.mkdirSync(APP_DATA_ROOT, { recursive: true });
  try {
    if (fs.existsSync(STATS_PATH)) {
      return { ...DEFAULT_STATS, ...JSON.parse(fs.readFileSync(STATS_PATH, 'utf8')) };
    }
  } catch {}
  return { ...DEFAULT_STATS, versionCounts: {} };
}

function saveStats(stats) {
  fs.mkdirSync(APP_DATA_ROOT, { recursive: true });
  const tmp = `${STATS_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(stats, null, 2), 'utf8');
  try { fs.renameSync(tmp, STATS_PATH); }
  catch { fs.copyFileSync(tmp, STATS_PATH); try { fs.unlinkSync(tmp); } catch {} }
}

function recordLaunchStart(mcVersion) {
  const s = loadStats();
  s.launchCount = (s.launchCount || 0) + 1;
  s.lastPlayedAt = new Date().toISOString();
  s.versionCounts = s.versionCounts || {};
  s.versionCounts[mcVersion] = (s.versionCounts[mcVersion] || 0) + 1;
  saveStats(s);
  return Date.now();
}

function recordLaunchEnd(startedMs) {
  if (!startedMs) return loadStats();
  const elapsedSec = Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
  const s = loadStats();
  s.totalPlaySeconds = (s.totalPlaySeconds || 0) + elapsedSec;
  saveStats(s);
  return s;
}

function getStatsSummary() {
  const s = loadStats();
  let favVersion = '1.21.4';
  let maxCnt = -1;
  for (const [ver, cnt] of Object.entries(s.versionCounts || {})) {
    if (cnt > maxCnt) { maxCnt = cnt; favVersion = ver; }
  }
  return {
    totalPlaySeconds: s.totalPlaySeconds || 0,
    launchCount: s.launchCount || 0,
    lastPlayedAt: s.lastPlayedAt,
    favVersion
  };
}

// Lightweight CPU usage sampler (delta between calls)
let prevCpuSnap = null;
function sampleCpuSnapshot() {
  const cpus = os.cpus();
  let idle = 0, total = 0;
  for (const c of cpus) {
    for (const t of Object.values(c.times)) total += t;
    idle += c.times.idle;
  }
  return { idle, total };
}

function getPcMetrics() {
  const now = sampleCpuSnapshot();
  let cpuPercent = 0;
  if (prevCpuSnap) {
    const idleDiff = now.idle - prevCpuSnap.idle;
    const totalDiff = now.total - prevCpuSnap.total;
    if (totalDiff > 0) {
      cpuPercent = Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)));
    }
  }
  prevCpuSnap = now;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const ramPercent = Math.round((usedMem / totalMem) * 100);

  return {
    cpuPercent,
    ramPercent,
    ramUsedGb: (usedMem / (1024 ** 3)).toFixed(1),
    ramTotalGb: (totalMem / (1024 ** 3)).toFixed(1),
    ramFreeGb: (freeMem / (1024 ** 3)).toFixed(1)
  };
}

function getRecentScreenshots(limit = 4) {
  const files = [];
  if (!fs.existsSync(INSTANCES_DIR)) return files;
  try {
    for (const ver of fs.readdirSync(INSTANCES_DIR)) {
      const scDir = path.join(INSTANCES_DIR, ver, 'screenshots');
      if (!fs.existsSync(scDir)) continue;
      for (const name of fs.readdirSync(scDir)) {
        if (!/\.(png|jpg|jpeg)$/i.test(name)) continue;
        const full = path.join(scDir, name);
        try {
          const st = fs.statSync(full);
          files.push({
            name,
            version: ver,
            path: full,
            url: pathToFileURL(full).href,
            mtimeMs: st.mtimeMs
          });
        } catch {}
      }
    }
  } catch {}
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files.slice(0, limit);
}

module.exports = {
  recordLaunchStart,
  recordLaunchEnd,
  getStatsSummary,
  getPcMetrics,
  getRecentScreenshots
};
