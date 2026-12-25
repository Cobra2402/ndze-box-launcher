const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { APP_DATA_ROOT } = require('./config');

const ACCOUNTS_PATH = path.join(APP_DATA_ROOT, 'accounts.json');
const EXT_ACCOUNTS_PATH = path.join(APP_DATA_ROOT, 'external-accounts.json');
const SESSION_PATH = path.join(APP_DATA_ROOT, 'session.json');

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,16}$/;
const MAX_PASSWORD_LEN = 128;

// Optional OS-level DPAPI cipher hooks injected from Electron main (safeStorage)
let cipherHooks = {
  encrypt: (plain) => Buffer.from(String(plain || ''), 'utf8').toString('base64'),
  decrypt: (enc) => Buffer.from(String(enc || ''), 'base64').toString('utf8')
};

function configureTokenCipher(encryptFn, decryptFn) {
  if (typeof encryptFn === 'function' && typeof decryptFn === 'function') {
    cipherHooks = { encrypt: encryptFn, decrypt: decryptFn };
  }
}

// In-memory brute-force protection: max 5 failed logins per account within 60s -> 30s lock
const failedLoginMap = new Map();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 30000;

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    fs.copyFileSync(tmp, filePath);
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function ensureStore() {
  fs.mkdirSync(APP_DATA_ROOT, { recursive: true });
  if (!fs.existsSync(ACCOUNTS_PATH)) {
    writeJsonAtomic(ACCOUNTS_PATH, { accounts: [] });
  }
}

function readAccounts() {
  ensureStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(ACCOUNTS_PATH, 'utf8'));
    return Array.isArray(parsed.accounts) ? parsed.accounts : [];
  } catch {
    return [];
  }
}

function writeAccounts(accounts) {
  ensureStore();
  writeJsonAtomic(ACCOUNTS_PATH, { accounts });
}

function readExternalAccountsRaw() {
  ensureStore();
  try {
    if (!fs.existsSync(EXT_ACCOUNTS_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(EXT_ACCOUNTS_PATH, 'utf8'));
    return Array.isArray(parsed.accounts) ? parsed.accounts : [];
  } catch {
    return [];
  }
}

function writeExternalAccountsRaw(list) {
  ensureStore();
  writeJsonAtomic(EXT_ACCOUNTS_PATH, { accounts: list });
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function verifyPassword(password, salt, expectedHash) {
  if (!password || String(password).length > MAX_PASSWORD_LEN) return false;
  const actual = Buffer.from(hashPassword(password, salt), 'hex');
  const expected = Buffer.from(String(expectedHash || ''), 'hex');
  if (actual.length === 0 || actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function signSessionToken(secretKey, identityKey, token) {
  return crypto
    .createHmac('sha256', String(secretKey))
    .update(`${identityKey}:${token}`)
    .digest('hex');
}

function verifySessionSignature(secretKey, identityKey, token, signature) {
  if (!token || !signature || typeof token !== 'string' || typeof signature !== 'string') return false;
  const expected = Buffer.from(signSessionToken(secretKey, identityKey, token), 'hex');
  let actual;
  try { actual = Buffer.from(signature, 'hex'); } catch { return false; }
  if (actual.length === 0 || actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function normalizeNick(username) {
  return String(username || '').trim().toLowerCase();
}

function findAccount(accounts, username) {
  const norm = normalizeNick(username);
  return accounts.find(a => a.usernameLower === norm) || null;
}

function toPublicUser(acc, provider = 'local') {
  return {
    username: acc.username,
    uuid: acc.uuid || '',
    provider,
    createdAt: acc.createdAt || acc.updatedAt || new Date().toISOString(),
    role: acc.role || (provider === 'microsoft' ? 'Лицензия MS' : (provider === 'elyby' ? 'Ely.by' : 'Игрок'))
  };
}

function checkRateLimit(normNick) {
  const rec = failedLoginMap.get(normNick);
  if (!rec) return null;
  if (rec.lockedUntil && Date.now() < rec.lockedUntil) {
    const sec = Math.ceil((rec.lockedUntil - Date.now()) / 1000);
    return `Слишком много неверных попыток. Повторите через ${sec} сек.`;
  }
  if (Date.now() - rec.windowStart > 60000) {
    failedLoginMap.delete(normNick);
  }
  return null;
}

function recordFailedLogin(normNick) {
  const now = Date.now();
  const rec = failedLoginMap.get(normNick) || { count: 0, windowStart: now, lockedUntil: 0 };
  if (now - rec.windowStart > 60000) {
    rec.count = 0;
    rec.windowStart = now;
  }
  rec.count++;
  if (rec.count >= MAX_FAILED_ATTEMPTS) {
    rec.lockedUntil = now + LOCKOUT_MS;
    rec.count = 0;
  }
  failedLoginMap.set(normNick, rec);
}

function clearFailedLogin(normNick) {
  failedLoginMap.delete(normNick);
}

function checkUsernameAvailability(username) {
  const trimmed = String(username || '').trim();
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      available: false,
      reason: 'Ник должен содержать 3–16 символов (латиница A-Z, цифры 0-9 и _)'
    };
  }
  const accounts = readAccounts();
  if (findAccount(accounts, trimmed)) {
    return {
      available: false,
      exists: true,
      reason: `Аккаунт "${trimmed}" уже существует — вы не имеете права регистрировать занятый ник!`
    };
  }
  return { available: true, exists: false };
}

function saveSession(account, remember = true, provider = 'local') {
  ensureStore();
  if (!remember) {
    try { if (fs.existsSync(SESSION_PATH)) fs.unlinkSync(SESSION_PATH); } catch {}
    return;
  }
  const token = crypto.randomBytes(24).toString('hex');
  const identityKey = provider === 'local' ? account.usernameLower : `${provider}:${account.uuid}`;
  const secretKey = provider === 'local' ? account.passwordHash : account.sessionSecret;
  const signature = signSessionToken(secretKey, identityKey, token);
  writeJsonAtomic(SESSION_PATH, {
    provider,
    username: account.username,
    usernameLower: normalizeNick(account.username),
    uuid: account.uuid || '',
    token,
    signature,
    loggedInAt: new Date().toISOString()
  });
}

function clearSession() {
  try { if (fs.existsSync(SESSION_PATH)) fs.unlinkSync(SESSION_PATH); } catch {}
}

function getCurrentSession() {
  ensureStore();
  try {
    if (!fs.existsSync(SESSION_PATH)) return null;
    const sess = JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8'));
    if (!sess || !sess.token || !sess.signature) return null;
    const provider = sess.provider || 'local';

    if (provider === 'local') {
      if (!sess.usernameLower) return null;
      const accounts = readAccounts();
      const acc = accounts.find(a => a.usernameLower === sess.usernameLower);
      if (!acc) return null;
      if (!verifySessionSignature(acc.passwordHash, acc.usernameLower, sess.token, sess.signature)) {
        clearSession();
        return null;
      }
      return toPublicUser(acc, 'local');
    }

    if (provider === 'microsoft' || provider === 'elyby') {
      const ext = readExternalAccountsRaw();
      const acc = ext.find(a => a.provider === provider && a.uuid === sess.uuid);
      if (!acc || !acc.sessionSecret) return null;
      if (!verifySessionSignature(acc.sessionSecret, `${provider}:${acc.uuid}`, sess.token, sess.signature)) {
        clearSession();
        return null;
      }
      return toPublicUser(acc, provider);
    }

    return null;
  } catch {
    return null;
  }
}

// ==================== EXTERNAL ACCOUNTS (MICROSOFT & ELY.BY) ====================
function saveExternalAccount(accountData, remember = true) {
  const list = readExternalAccountsRaw();
  const sessionSecret = crypto.randomBytes(32).toString('hex');
  const stored = {
    provider: accountData.provider,
    username: accountData.username,
    usernameLower: normalizeNick(accountData.username),
    uuid: accountData.uuid,
    role: accountData.role || (accountData.provider === 'microsoft' ? 'Лицензия MS' : 'Ely.by'),
    accessTokenEnc: cipherHooks.encrypt(accountData.accessToken || ''),
    refreshTokenEnc: accountData.refreshToken ? cipherHooks.encrypt(accountData.refreshToken) : '',
    clientTokenEnc: accountData.clientToken ? cipherHooks.encrypt(accountData.clientToken) : '',
    expiresAt: Number(accountData.expiresAt) || 0,
    sessionSecret,
    updatedAt: new Date().toISOString()
  };

  const idx = list.findIndex(a => a.provider === stored.provider && a.uuid === stored.uuid);
  if (idx >= 0) list[idx] = stored;
  else list.push(stored);
  writeExternalAccountsRaw(list);
  saveSession(stored, remember, stored.provider);

  return {
    ok: true,
    user: toPublicUser(stored, stored.provider)
  };
}

function getExternalSecrets(provider, uuid) {
  const list = readExternalAccountsRaw();
  const acc = list.find(a => a.provider === provider && a.uuid === uuid);
  if (!acc) return null;
  try {
    return {
      provider: acc.provider,
      username: acc.username,
      uuid: acc.uuid,
      role: acc.role,
      accessToken: acc.accessTokenEnc ? cipherHooks.decrypt(acc.accessTokenEnc) : '',
      refreshToken: acc.refreshTokenEnc ? cipherHooks.decrypt(acc.refreshTokenEnc) : '',
      clientToken: acc.clientTokenEnc ? cipherHooks.decrypt(acc.clientTokenEnc) : '',
      expiresAt: Number(acc.expiresAt) || 0
    };
  } catch {
    return null;
  }
}

function listAllAccounts() {
  const locals = readAccounts().map(a => toPublicUser(a, 'local'));
  const externals = readExternalAccountsRaw().map(a => toPublicUser(a, a.provider));
  return [...externals, ...locals];
}

function switchSavedAccount(provider, identifier) {
  if (provider === 'microsoft' || provider === 'elyby') {
    const ext = readExternalAccountsRaw();
    const acc = ext.find(a => a.provider === provider && (a.uuid === identifier || a.usernameLower === normalizeNick(identifier)));
    if (!acc) return { ok: false, error: 'Сохранённый аккаунт не найден.' };
    saveSession(acc, true, provider);
    return { ok: true, user: toPublicUser(acc, provider) };
  }
  return { ok: false, error: 'Для локального аккаунта NDZE войдите с паролем.' };
}

function removeExternalAccount(provider, uuid) {
  const ext = readExternalAccountsRaw();
  const filtered = ext.filter(a => !(a.provider === provider && a.uuid === uuid));
  writeExternalAccountsRaw(filtered);
  return { ok: true };
}

// ==================== LOCAL NDZE ACCOUNTS ====================
function registerAccount(username, password, remember = true) {
  const trimmed = String(username || '').trim();
  if (!USERNAME_REGEX.test(trimmed)) {
    return { ok: false, error: 'Ник должен быть от 3 до 16 символов (только A-Z, 0-9 и _).' };
  }
  if (!password || String(password).length < 4 || String(password).length > MAX_PASSWORD_LEN) {
    return { ok: false, error: `Пароль должен содержать от 4 до ${MAX_PASSWORD_LEN} символов.` };
  }

  const accounts = readAccounts();
  const existing = findAccount(accounts, trimmed);
  if (existing) {
    return {
      ok: false,
      code: 'ACCOUNT_EXISTS',
      error: `Аккаунт "${existing.username}" уже существует! У вас нет прав регистрировать занятый ник — войдите с паролем или выберите другой.`
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(password, salt);
  const account = {
    username: trimmed,
    usernameLower: normalizeNick(trimmed),
    salt,
    passwordHash,
    role: accounts.length === 0 ? 'Владелец' : 'Игрок',
    createdAt: new Date().toISOString()
  };

  accounts.push(account);
  writeAccounts(accounts);
  saveSession(account, remember, 'local');

  return {
    ok: true,
    user: toPublicUser(account, 'local')
  };
}

function loginAccount(username, password, remember = true) {
  const trimmed = String(username || '').trim();
  if (!trimmed || !password) {
    return { ok: false, error: 'Введите никнейм и пароль.' };
  }
  const norm = normalizeNick(trimmed);
  const lockMsg = checkRateLimit(norm);
  if (lockMsg) {
    return { ok: false, code: 'RATE_LIMITED', error: lockMsg };
  }

  const accounts = readAccounts();
  const account = findAccount(accounts, trimmed);
  if (!account) {
    recordFailedLogin(norm);
    return { ok: false, error: `Аккаунт "${trimmed}" не найден. Сначала зарегистрируйтесь!` };
  }

  if (!verifyPassword(password, account.salt, account.passwordHash)) {
    recordFailedLogin(norm);
    return {
      ok: false,
      code: 'WRONG_PASSWORD',
      error: `Неверный пароль для аккаунта "${account.username}"! Доступ запрещён.`
    };
  }

  clearFailedLogin(norm);
  saveSession(account, remember, 'local');
  return {
    ok: true,
    user: toPublicUser(account, 'local')
  };
}

function changePassword(username, oldPassword, newPassword) {
  if (!newPassword || String(newPassword).length < 4 || String(newPassword).length > MAX_PASSWORD_LEN) {
    return { ok: false, error: `Новый пароль должен быть от 4 до ${MAX_PASSWORD_LEN} символов.` };
  }
  const accounts = readAccounts();
  const account = findAccount(accounts, username);
  if (!account) return { ok: false, error: 'Аккаунт не найден.' };
  if (!verifyPassword(oldPassword, account.salt, account.passwordHash)) {
    return { ok: false, error: 'Старый пароль указан неверно.' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  account.salt = salt;
  account.passwordHash = hashPassword(newPassword, salt);
  writeAccounts(accounts);
  if (fs.existsSync(SESSION_PATH)) saveSession(account, true, 'local');
  return { ok: true };
}

function listRegisteredCount() {
  return readAccounts().length + readExternalAccountsRaw().length;
}

module.exports = {
  configureTokenCipher,
  checkUsernameAvailability,
  getCurrentSession,
  saveExternalAccount,
  getExternalSecrets,
  listAllAccounts,
  switchSavedAccount,
  removeExternalAccount,
  registerAccount,
  loginAccount,
  clearSession,
  changePassword,
  listRegisteredCount
};
