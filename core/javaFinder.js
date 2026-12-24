const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

function probeJava(execPath) {
  try {
    if (!execPath || !fs.existsSync(execPath)) return null;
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

function collectCandidatePaths() {
  const candidates = new Set();

  // Check PATH via where.exe
  try {
    const whereOut = execFileSync('where', ['java.exe'], { encoding: 'utf8', timeout: 3000 });
    whereOut.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach(p => candidates.add(p));
  } catch {
    // ignore
  }

  // JAVA_HOME
  if (process.env.JAVA_HOME) {
    candidates.add(path.join(process.env.JAVA_HOME, 'bin', 'java.exe'));
  }

  // Common Windows JDK/JRE roots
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
    } catch {
      // ignore permission issues
    }
  }

  return Array.from(candidates);
}

function findBestJava(preferredPath = '') {
  if (preferredPath) {
    const info = probeJava(preferredPath);
    if (info && info.major >= 21) return info;
  }

  const found = [];
  for (const cand of collectCandidatePaths()) {
    const info = probeJava(cand);
    if (info) found.push(info);
  }

  // Prefer Java 21+ (required for Minecraft 1.21.4), highest version first, prefer non-javapath real bin path
  found.sort((a, b) => {
    const aOk = a.major >= 21 ? 1 : 0;
    const bOk = b.major >= 21 ? 1 : 0;
    if (aOk !== bOk) return bOk - aOk;
    if (a.major !== b.major) return b.major - a.major;
    const aReal = a.path.toLowerCase().includes('javapath') ? 0 : 1;
    const bReal = b.path.toLowerCase().includes('javapath') ? 0 : 1;
    return bReal - aReal;
  });

  return found[0] || null;
}

function toJavaw(javaExePath) {
  if (!javaExePath) return javaExePath;
  const javaw = javaExePath.replace(/java\.exe$/i, 'javaw.exe');
  return fs.existsSync(javaw) ? javaw : javaExePath;
}

module.exports = {
  probeJava,
  findBestJava,
  toJavaw
};
