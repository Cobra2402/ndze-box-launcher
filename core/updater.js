const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const { spawn } = require('child_process');

const GITHUB_OWNER = 'Cobra2402';
const GITHUB_REPO = 'ndze-box-launcher';
const LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'NDZE-Box-Launcher-Updater/2.0',
        'Accept': 'application/vnd.github+json'
      },
      timeout: 15000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchJson(res.headers.location));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`GitHub API HTTP ${res.statusCode}`));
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
    req.on('timeout', () => { req.destroy(); reject(new Error('GitHub API timeout')); });
  });
}

async function checkForUpdates(currentVersion) {
  try {
    const release = await fetchJson(LATEST_RELEASE_URL);
    const latestVersion = String(release.tag_name || '').replace(/^v/i, '');
    const exeAsset = (release.assets || []).find(a =>
      a.name && a.name.toLowerCase().endsWith('.exe')
    );

    const hasUpdate = latestVersion && compareSemver(latestVersion, currentVersion) > 0 && Boolean(exeAsset);
    return {
      ok: true,
      hasUpdate,
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      releaseName: release.name || `v${latestVersion}`,
      notes: (release.body || '').slice(0, 600),
      htmlUrl: release.html_url || `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`,
      assetName: exeAsset ? exeAsset.name : null,
      downloadUrl: exeAsset ? exeAsset.browser_download_url : null,
      assetSize: exeAsset ? exeAsset.size : 0
    };
  } catch (err) {
    return {
      ok: false,
      hasUpdate: false,
      currentVersion,
      error: err.message
    };
  }
}

function downloadInstaller(url, filename, onProgress) {
  return new Promise((resolve, reject) => {
    const dest = path.join(os.tmpdir(), filename || 'NDZE-Box-Launcher-Update.exe');
    const doGet = (targetUrl, depth = 0) => {
      if (depth > 6) return reject(new Error('Too many redirects'));
      const req = https.get(targetUrl, {
        headers: { 'User-Agent': 'NDZE-Box-Launcher-Updater/2.0' },
        timeout: 60000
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
        file.on('finish', () => file.close(() => resolve(dest)));
        file.on('error', (err) => {
          try { fs.unlinkSync(dest); } catch {}
          reject(err);
        });
      });
      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('Update download timeout')); });
    };
    doGet(url);
  });
}

function launchInstallerAndExit(installerPath, quitFn) {
  const child = spawn(installerPath, [], {
    detached: true,
    stdio: 'ignore'
  });
  child.unref();
  if (typeof quitFn === 'function') {
    setTimeout(quitFn, 500);
  }
}

module.exports = {
  GITHUB_OWNER,
  GITHUB_REPO,
  compareSemver,
  checkForUpdates,
  downloadInstaller,
  launchInstallerAndExit
};
