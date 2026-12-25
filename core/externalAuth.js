const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

// Official Minecraft Desktop Client ID used with login.live.com official OAuth2 flow
const MS_CLIENT_ID = '00000000402b5328';
const MS_REDIRECT_URI = 'https://login.live.com/oauth20_desktop.srf';
const MS_SCOPE = 'service::user.auth.xboxlive.com::MBI_SSL';

const MICROSOFT_AUTH_URL =
  'https://login.live.com/oauth20_authorize.srf' +
  `?client_id=${encodeURIComponent(MS_CLIENT_ID)}` +
  '&response_type=code' +
  `&scope=${encodeURIComponent(MS_SCOPE)}` +
  `&redirect_uri=${encodeURIComponent(MS_REDIRECT_URI)}` +
  '&prompt=select_account';

const ELY_AUTH_SERVER = 'https://authserver.ely.by';
const ELY_AUTHLIB_META_URL = 'https://authserver.ely.by/api/authlib-injector';
const AUTHLIB_INJECTOR_LATEST_URL = 'https://authlib-injector.yushi.moe/artifact/latest.json';

function formatUuid(raw) {
  const clean = String(raw || '').replace(/-/g, '').trim();
  if (clean.length !== 32) return String(raw || '');
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20)}`;
}

function httpsRequestJson(url, { method = 'GET', headers = {}, body = null, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body === null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const reqHeaders = {
      'User-Agent': 'NDZELauncher/3.0',
      'Accept': 'application/json',
      ...headers
    };
    if (payload !== null && !reqHeaders['Content-Length']) {
      reqHeaders['Content-Length'] = Buffer.byteLength(payload, 'utf8');
    }

    const req = https.request({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method,
      headers: reqHeaders,
      timeout
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = data ? JSON.parse(data) : {}; } catch { parsed = { raw: data }; }
        resolve({ status: res.statusCode || 0, data: parsed, raw: data });
      });
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout: ${u.hostname}`)); });
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function downloadFileWithSha256(url, destPath, expectedSha256 = null) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.tmp`;
    const doGet = (targetUrl, depth = 0) => {
      if (depth > 6) return reject(new Error('Too many redirects'));
      const req = https.get(targetUrl, {
        headers: { 'User-Agent': 'NDZELauncher/3.0' },
        timeout: 45000
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return doGet(res.headers.location, depth + 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} downloading authlib-injector`));
        }
        const hash = crypto.createHash('sha256');
        const out = fs.createWriteStream(tmpPath);
        res.on('data', chunk => hash.update(chunk));
        res.pipe(out);
        out.on('finish', () => out.close(() => {
          const actual = hash.digest('hex').toLowerCase();
          if (expectedSha256 && actual !== expectedSha256.toLowerCase()) {
            try { fs.unlinkSync(tmpPath); } catch {}
            return reject(new Error('SHA-256 mismatch for authlib-injector.jar'));
          }
          try { fs.renameSync(tmpPath, destPath); resolve(destPath); }
          catch { fs.copyFileSync(tmpPath, destPath); try { fs.unlinkSync(tmpPath); } catch {} resolve(destPath); }
        }));
        out.on('error', (err) => { try { fs.unlinkSync(tmpPath); } catch {} reject(err); });
      });
      req.on('error', (err) => { try { fs.unlinkSync(tmpPath); } catch {} reject(err); });
      req.on('timeout', () => { req.destroy(); try { fs.unlinkSync(tmpPath); } catch {} reject(new Error('Download timeout')); });
    };
    doGet(url);
  });
}

// ==================== MICROSOFT OFFICIAL OAUTH2 -> XBL -> XSTS -> MINECRAFT ====================
async function completeMicrosoftChain(msAccessToken, msRefreshToken) {
  // 1. Xbox Live (XBL)
  const xblRes = await httpsRequestJson('https://user.auth.xboxlive.com/user/authenticate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      Properties: {
        AuthMethod: 'RPS',
        SiteName: 'user.auth.xboxlive.com',
        RpsTicket: msAccessToken
      },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT'
    }
  });
  if (xblRes.status !== 200 || !xblRes.data?.Token) {
    throw new Error(`Ошибка Xbox Live (HTTP ${xblRes.status}). Проверьте аккаунт Microsoft.`);
  }
  const xblToken = xblRes.data.Token;
  const uhs = xblRes.data?.DisplayClaims?.xui?.[0]?.uhs;
  if (!uhs) throw new Error('Не удалось получить Xbox User Hash (uhs).');

  // 2. XSTS Token for Minecraft Services
  const xstsRes = await httpsRequestJson('https://xsts.auth.xboxlive.com/xsts/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      Properties: {
        SandboxId: 'RETAIL',
        UserTokens: [xblToken]
      },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT'
    }
  });
  if (xstsRes.status !== 200 || !xstsRes.data?.Token) {
    const xerr = Number(xstsRes.data?.XErr);
    if (xerr === 2148916233) {
      throw new Error('У этого Microsoft-аккаунта нет профиля Xbox. Создайте профиль на xbox.com и повторите вход.');
    }
    if (xerr === 2148916235) {
      throw new Error('Xbox Live недоступен в регионе этого аккаунта.');
    }
    if (xerr === 2148916236 || xerr === 2148916237) {
      throw new Error('Требуется подтверждение возраста в настройках Xbox.');
    }
    if (xerr === 2148916238) {
      throw new Error('Это детский аккаунт Microsoft — добавьте его в семью (family.microsoft.com), чтобы играть в Minecraft.');
    }
    throw new Error(`Ошибка авторизации XSTS (HTTP ${xstsRes.status}).`);
  }
  const xstsToken = xstsRes.data.Token;

  // 3. Minecraft Services Login
  const mcLoginRes = await httpsRequestJson('https://api.minecraftservices.com/authentication/login_with_xbox', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      identityToken: `XBL3.0 x=${uhs};${xstsToken}`
    }
  });
  if (mcLoginRes.status !== 200 || !mcLoginRes.data?.access_token) {
    throw new Error(`Ошибка входа в Minecraft Services (HTTP ${mcLoginRes.status}).`);
  }
  const mcAccessToken = mcLoginRes.data.access_token;
  const expiresInSec = Number(mcLoginRes.data.expires_in) || 86400;

  // 4. Official Minecraft Profile (verifies real Java Edition license & username/UUID)
  const profRes = await httpsRequestJson('https://api.minecraftservices.com/minecraft/profile', {
    method: 'GET',
    headers: { Authorization: `Bearer ${mcAccessToken}` }
  });
  if (profRes.status === 404 || !profRes.data?.id || !profRes.data?.name) {
    throw new Error('На этом аккаунте Microsoft не куплена лицензия Minecraft: Java Edition (или нет профиля игрока на minecraft.net).');
  }
  if (profRes.status !== 200) {
    throw new Error(`Не удалось загрузить профиль Minecraft (HTTP ${profRes.status}).`);
  }

  return {
    provider: 'microsoft',
    username: profRes.data.name,
    uuid: formatUuid(profRes.data.id),
    accessToken: mcAccessToken,
    refreshToken: msRefreshToken || '',
    expiresAt: Date.now() + Math.max(300, expiresInSec - 120) * 1000,
    role: 'Лицензия MS'
  };
}

async function exchangeMicrosoftCode(authCode) {
  if (!authCode) throw new Error('Не получен код авторизации от Microsoft.');
  const form = new URLSearchParams({
    client_id: MS_CLIENT_ID,
    code: authCode,
    grant_type: 'authorization_code',
    redirect_uri: MS_REDIRECT_URI,
    scope: MS_SCOPE
  }).toString();

  const tokRes = await httpsRequestJson('https://login.live.com/oauth20_token.srf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form
  });
  if (tokRes.status !== 200 || !tokRes.data?.access_token) {
    throw new Error(`Microsoft OAuth ошибка: ${tokRes.data?.error_description || tokRes.data?.error || `HTTP ${tokRes.status}`}`);
  }
  return completeMicrosoftChain(tokRes.data.access_token, tokRes.data.refresh_token || '');
}

async function refreshMicrosoftAccount(refreshToken) {
  if (!refreshToken) throw new Error('Нет refresh-токена Microsoft — выполните повторный вход.');
  const form = new URLSearchParams({
    client_id: MS_CLIENT_ID,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
    redirect_uri: MS_REDIRECT_URI,
    scope: MS_SCOPE
  }).toString();

  const tokRes = await httpsRequestJson('https://login.live.com/oauth20_token.srf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form
  });
  if (tokRes.status !== 200 || !tokRes.data?.access_token) {
    throw new Error('Сессия Microsoft истекла — войдите через Microsoft снова.');
  }
  return completeMicrosoftChain(tokRes.data.access_token, tokRes.data.refresh_token || refreshToken);
}

// ==================== ELY.BY OFFICIAL AUTHSERVER + AUTHLIB-INJECTOR ====================
async function loginElyBy(usernameOrEmail, password, totpCode = '') {
  const login = String(usernameOrEmail || '').trim();
  const pass = String(password || '');
  const totp = String(totpCode || '').replace(/\s+/g, '').trim();
  if (!login || !pass) {
    return { ok: false, error: 'Введите логин (или Email) и пароль от аккаунта Ely.by.' };
  }

  const clientToken = crypto.randomBytes(16).toString('hex');
  // Official Ely.by authserver accepts 2FA code appended as "password:totp" when TOTP is enabled
  const finalPassword = totp ? `${pass}:${totp}` : pass;

  const res = await httpsRequestJson(`${ELY_AUTH_SERVER}/auth/authenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      username: login,
      password: finalPassword,
      clientToken,
      requestUser: true
    }
  });

  if (res.status === 200 && res.data?.accessToken && res.data?.selectedProfile) {
    const prof = res.data.selectedProfile;
    return {
      ok: true,
      account: {
        provider: 'elyby',
        username: prof.name,
        uuid: formatUuid(prof.id),
        accessToken: res.data.accessToken,
        clientToken: res.data.clientToken || clientToken,
        expiresAt: Date.now() + 7 * 24 * 3600 * 1000,
        role: 'Ely.by'
      }
    };
  }

  const errMsg = String(res.data?.errorMessage || '');
  if (/two factor/i.test(errMsg) || /totp/i.test(errMsg)) {
    return {
      ok: false,
      needs2fa: true,
      error: 'На аккаунте Ely.by включена 2FA — введите 6-значный код из приложения.'
    };
  }
  if (/invalid credentials/i.test(errMsg)) {
    return {
      ok: false,
      error: 'Неверный логин/Email или пароль Ely.by. Проверьте данные на account.ely.by.'
    };
  }
  return {
    ok: false,
    error: errMsg || `Ошибка сервера Ely.by (HTTP ${res.status}).`
  };
}

async function validateOrRefreshElyBy(account) {
  if (!account || !account.accessToken) {
    throw new Error('Сессия Ely.by отсутствует — войдите в Ely.by снова.');
  }
  const valRes = await httpsRequestJson(`${ELY_AUTH_SERVER}/auth/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      accessToken: account.accessToken,
      clientToken: account.clientToken || ''
    }
  });
  if (valRes.status === 204 || valRes.status === 200) {
    return account;
  }

  const refRes = await httpsRequestJson(`${ELY_AUTH_SERVER}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      accessToken: account.accessToken,
      clientToken: account.clientToken || '',
      requestUser: true
    }
  });
  if (refRes.status === 200 && refRes.data?.accessToken) {
    const prof = refRes.data.selectedProfile || {};
    return {
      ...account,
      username: prof.name || account.username,
      uuid: prof.id ? formatUuid(prof.id) : account.uuid,
      accessToken: refRes.data.accessToken,
      clientToken: refRes.data.clientToken || account.clientToken,
      expiresAt: Date.now() + 7 * 24 * 3600 * 1000
    };
  }
  throw new Error('Сессия Ely.by истекла — выполните повторный вход в аккаунт Ely.by.');
}

async function ensureAuthlibInjector(sharedDir, onProgress, onLog) {
  const jarPath = path.join(sharedDir, 'authlib-injector.jar');
  const metaCachePath = path.join(sharedDir, 'ely-authlib-meta.b64');

  if (!fs.existsSync(jarPath) || fs.statSync(jarPath).size < 100000) {
    if (onProgress) onProgress({ stage: 'Загрузка authlib-injector (Ely.by)...', percent: 84, detail: 'Официальный агент скинов и авторизации' });
    if (onLog) onLog('[Ely.by] Скачивание официального authlib-injector.jar...');
    const latest = await httpsRequestJson(AUTHLIB_INJECTOR_LATEST_URL);
    if (latest.status !== 200 || !latest.data?.download_url) {
      throw new Error('Не удалось получить метаданные authlib-injector.');
    }
    await downloadFileWithSha256(latest.data.download_url, jarPath, latest.data?.checksums?.sha256 || null);
    if (onLog) onLog(`[Ely.by] authlib-injector v${latest.data.version} загружен и проверен (SHA-256 ✔).`);
  }

  // Prefetch official Ely.by Yggdrasil metadata so game launch is instant and resilient
  let prefetchedB64 = '';
  try {
    const metaRes = await httpsRequestJson(ELY_AUTHLIB_META_URL, { timeout: 10000 });
    if (metaRes.status === 200 && metaRes.raw) {
      prefetchedB64 = Buffer.from(metaRes.raw, 'utf8').toString('base64');
      fs.writeFileSync(metaCachePath, prefetchedB64, 'utf8');
    }
  } catch {
    try {
      if (fs.existsSync(metaCachePath)) prefetchedB64 = fs.readFileSync(metaCachePath, 'utf8').trim();
    } catch {}
  }

  return { jarPath, prefetchedB64 };
}

module.exports = {
  MICROSOFT_AUTH_URL,
  MS_REDIRECT_URI,
  ELY_AUTH_SERVER,
  formatUuid,
  exchangeMicrosoftCode,
  refreshMicrosoftAccount,
  loginElyBy,
  validateOrRefreshElyBy,
  ensureAuthlibInjector
};
