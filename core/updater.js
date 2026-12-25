const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const { spawn } = require('child_process');

const GITHUB_OWNER = 'Cobra2402';
const GITHUB_REPO = 'ndze-box-launcher';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const LATEST_RELEASE_WEB = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
const NEWS_RAW_URL = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/news.json`;
const DISCORD_INVITE_CODE = 'K8Dr95WcHp';
const DISCORD_NEWS_URL = `https://discord.gg/${DISCORD_INVITE_CODE}`;
const DISCORD_INVITE_API = `https://discord.com/api/v10/invites/${DISCORD_INVITE_CODE}?with_counts=true`;
const ALLOWED_RELEASE_PREFIX = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/`;
const TRUSTED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com'
]);
const SAFE_ASSET_REGEX = /^NDZE-(?:Box-)?Launcher-Setup-\d+\.\d+\.\d+\.exe$/i;

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function isTrustedDownloadUrl(rawUrl, requirePrefix = false) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:') return false;
    if (requirePrefix) {
      return u.href.startsWith(ALLOWED_RELEASE_PREFIX);
    }
    return TRUSTED_DOWNLOAD_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function sanitizeInstallerName(filename) {
  const base = path.basename(String(filename || ''));
  if (SAFE_ASSET_REGEX.test(base)) return base;
  return 'NDZE-Launcher-Update.exe';
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'NDZE-Launcher-Updater/2.7',
        'Accept': 'application/vnd.github+json'
      },
      timeout: 12000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchJson(res.headers.location));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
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
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

// Zero-rate-limit check via GitHub Web /releases/latest 302 redirect!
function checkViaWebRedirect() {
  return new Promise((resolve, reject) => {
    const req = https.request(LATEST_RELEASE_WEB, {
      method: 'HEAD',
      headers: { 'User-Agent': 'NDZE-Launcher-Updater/2.7' },
      timeout: 10000
    }, (res) => {
      res.resume();
      const loc = res.headers.location || '';
      const match = loc.match(/\/releases\/tag\/v?([0-9]+\.[0-9]+\.[0-9]+)/i);
      if (!match) return reject(new Error('No release tag in redirect'));
      const ver = match[1];
      const tag = `v${ver}`;
      const assetName = `NDZE-Launcher-Setup-${ver}.exe`;
      resolve({
        latestVersion: ver,
        releaseName: `NDZE Launcher ${tag}`,
        htmlUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tag/${tag}`,
        assetName,
        downloadUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${tag}/${assetName}`
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('redirect timeout')); });
    req.end();
  });
}

async function checkForUpdates(currentVersion) {
  try {
    const info = await checkViaWebRedirect();
    const hasUpdate = compareSemver(info.latestVersion, currentVersion) > 0;
    return { ok: true, hasUpdate, currentVersion, ...info };
  } catch {
    try {
      const release = await fetchJson(LATEST_RELEASE_API);
      const latestVersion = String(release.tag_name || '').replace(/^v/i, '');
      const exeAsset = (release.assets || []).find(a => a.name && SAFE_ASSET_REGEX.test(a.name));
      const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0 && exeAsset);
      return {
        ok: true,
        hasUpdate,
        currentVersion,
        latestVersion: latestVersion || currentVersion,
        releaseName: release.name || `v${latestVersion}`,
        htmlUrl: release.html_url || LATEST_RELEASE_WEB,
        assetName: exeAsset ? exeAsset.name : null,
        downloadUrl: exeAsset ? exeAsset.browser_download_url : null
      };
    } catch (err) {
      return { ok: false, hasUpdate: false, currentVersion, error: err.message };
    }
  }
}

const FALLBACK_NEWS = [
  {
    tag: 'НОВОЕ • v2.8.0',
    date: 'Сегодня',
    channel: '📢│новости',
    title: '24 темы оформления + отдельная вкладка «Новости» с Discord!',
    body: 'Добавлено 12 новых цветовых тем (всего 24) и отдельный раздел «Новости» с живым онлайном нашего Discord-сервера и прямой ссылкой на канал #новости.'
  },
  {
    tag: 'БЕЗОПАСНОСТЬ • v2.7.1',
    date: 'Недавно',
    channel: '📢│новости',
    title: 'Усиленная защита + HD-логотип 512×512 и 3D-аватарки',
    body: 'Включён Electron Sandbox, подпись сессий HMAC-SHA256, защита авто-обновления и загрузка своей HD-аватарки.'
  },
  {
    tag: 'СЕРВЕР • mc.ndze.com',
    date: 'Сезон 1',
    channel: '📢│новости',
    title: 'Поддержка 1.21.4, 1.21.11 и 26.3 на Vulkan API',
    body: 'Подключайся на mc.ndze.com в 1 клик с авто-установкой VulkanMod, BadOptimizations, Krypton и Dynamic FPS.'
  }
];

async function fetchNews() {
  try {
    const data = await fetchJson(NEWS_RAW_URL);
    if (Array.isArray(data) && data.length > 0) return data.slice(0, 10);
  } catch {}
  return FALLBACK_NEWS;
}

async function fetchDiscordInfo() {
  try {
    const d = await fetchJson(DISCORD_INVITE_API);
    const guild = d && d.guild ? d.guild : {};
    const channel = d && d.channel ? d.channel : {};
    const iconUrl = (guild.id && guild.icon)
      ? `https://cdn.discordapp.com/icons/${encodeURIComponent(guild.id)}/${encodeURIComponent(guild.icon)}.png?size=128`
      : '';
    return {
      ok: true,
      inviteUrl: DISCORD_NEWS_URL,
      guildName: guild.name || 'NDZE Discord',
      channelName: channel.name || '📢│новости',
      onlineCount: Number(d.approximate_presence_count) || 0,
      memberCount: Number(d.approximate_member_count) || 0,
      iconUrl
    };
  } catch {
    return {
      ok: false,
      inviteUrl: DISCORD_NEWS_URL,
      guildName: 'NDZE Discord',
      channelName: '📢│новости',
      onlineCount: 0,
      memberCount: 0,
      iconUrl: ''
    };
  }
}

function verifyPeHeader(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (st.size < 1024 * 1024) return false;
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(2);
    fs.readSync(fd, hdr, 0, 2, 0);
    fs.closeSync(fd);
    return hdr[0] === 0x4d && hdr[1] === 0x5a; // 'MZ'
  } catch {
    return false;
  }
}

function downloadInstaller(url, filename, onProgress) {
  return new Promise((resolve, reject) => {
    if (!isTrustedDownloadUrl(url, true)) {
      return reject(new Error('Недоверенный URL обновления — загрузка заблокирована!'));
    }
    const safeName = sanitizeInstallerName(filename);
    const dest = path.join(os.tmpdir(), safeName);
    const doGet = (targetUrl, depth = 0) => {
      if (depth > 8) return reject(new Error('Too many redirects'));
      if (!isTrustedDownloadUrl(targetUrl, false)) {
        return reject(new Error('Редирект на недоверенный хост заблокирован!'));
      }
      const req = https.get(targetUrl, {
        headers: { 'User-Agent': 'NDZE-Launcher-Updater/2.7' },
        timeout: 120000
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return doGet(res.headers.location, depth + 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Download HTTP ${res.statusCode}`));
        }
        const total = parseInt(res.headers['content-length'] || '0', 10);
        let received = 0;
        const file = fs.createWriteStream(dest);
        res.on('data', (chunk) => {
          received += chunk.length;
          if (onProgress && total > 0) {
            onProgress(Math.min(100, Math.floor((received / total) * 100)), received, total);
          }
        });
        res.pipe(file);
        file.on('finish', () => file.close(() => {
          if (!verifyPeHeader(dest)) {
            try { fs.unlinkSync(dest); } catch {}
            return reject(new Error('Файл установщика повреждён (неверный формат EXE)'));
          }
          resolve(dest);
        }));
        file.on('error', (err) => { try { fs.unlinkSync(dest); } catch {} reject(err); });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('Update download timeout')); });
    };
    doGet(url);
  });
}

function launchInstallerAndExit(installerPath, quitFn) {
  const resolved = path.resolve(String(installerPath || ''));
  const tmpRoot = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(tmpRoot) || !SAFE_ASSET_REGEX.test(path.basename(resolved))) {
    throw new Error('Заблокирован запуск недоверенного файла');
  }
  const child = spawn(resolved, [], { detached: true, stdio: 'ignore' });
  child.unref();
  if (typeof quitFn === 'function') setTimeout(quitFn, 500);
}

module.exports = {
  GITHUB_OWNER,
  GITHUB_REPO,
  compareSemver,
  isTrustedDownloadUrl,
  sanitizeInstallerName,
  checkForUpdates,
  fetchNews,
  fetchDiscordInfo,
  DISCORD_NEWS_URL,
  downloadInstaller,
  launchInstallerAndExit
};
