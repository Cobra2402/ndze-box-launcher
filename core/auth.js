const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { APP_DATA_ROOT } = require('./config');

const ACCOUNTS_PATH = path.join(APP_DATA_ROOT, 'accounts.json');
const SESSION_PATH = path.join(APP_DATA_ROOT, 'session.json');

// Case-insensitive reserved names that cannot be registered by regular users unless already owned
const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,16}$/;

function ensureStore() {
  fs.mkdirSync(APP_DATA_ROOT, { recursive: true });
  if (!fs.existsSync(ACCOUNTS_PATH)) {
    fs.writeFileSync(ACCOUNTS_PATH, JSON.stringify({ accounts: [] }, null, 2), 'utf8');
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
  fs.writeFileSync(ACCOUNTS_PATH, JSON.stringify({ accounts }, null, 2), 'utf8');
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function verifyPassword(password, salt, expectedHash) {
  const actual = Buffer.from(hashPassword(password, salt), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function normalizeNick(username) {
  return String(username || '').trim().toLowerCase();
}

function findAccount(accounts, username) {
  const norm = normalizeNick(username);
  return accounts.find(a => a.usernameLower === norm) || null;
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

function saveSession(account, remember = true) {
  ensureStore();
  if (!remember) {
    try { if (fs.existsSync(SESSION_PATH)) fs.unlinkSync(SESSION_PATH); } catch {}
    return;
  }
  const token = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(SESSION_PATH, JSON.stringify({
    username: account.username,
    usernameLower: account.usernameLower,
    token,
    loggedInAt: new Date().toISOString()
  }, null, 2), 'utf8');
}

function clearSession() {
  try { if (fs.existsSync(SESSION_PATH)) fs.unlinkSync(SESSION_PATH); } catch {}
}

function getCurrentSession() {
  ensureStore();
  try {
    if (!fs.existsSync(SESSION_PATH)) return null;
    const sess = JSON.parse(fs.readFileSync(SESSION_PATH, 'utf8'));
    if (!sess || !sess.usernameLower) return null;
    const accounts = readAccounts();
    const acc = accounts.find(a => a.usernameLower === sess.usernameLower);
    if (!acc) return null;
    return {
      username: acc.username,
      createdAt: acc.createdAt,
      role: acc.role || 'Игрок'
    };
  } catch {
    return null;
  }
}

function registerAccount(username, password, remember = true) {
  const trimmed = String(username || '').trim();
  if (!USERNAME_REGEX.test(trimmed)) {
    return { ok: false, error: 'Ник должен быть от 3 до 16 символов (только A-Z, 0-9 и _).' };
  }
  if (!password || String(password).length < 4) {
    return { ok: false, error: 'Пароль должен содержать минимум 4 символа.' };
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
  saveSession(account, remember);

  return {
    ok: true,
    user: {
      username: account.username,
      createdAt: account.createdAt,
      role: account.role
    }
  };
}

function loginAccount(username, password, remember = true) {
  const trimmed = String(username || '').trim();
  if (!trimmed || !password) {
    return { ok: false, error: 'Введите никнейм и пароль.' };
  }

  const accounts = readAccounts();
  const account = findAccount(accounts, trimmed);
  if (!account) {
    return { ok: false, error: `Аккаунт "${trimmed}" не найден. Сначала зарегистрируйтесь!` };
  }

  if (!verifyPassword(password, account.salt, account.passwordHash)) {
    return {
      ok: false,
      code: 'WRONG_PASSWORD',
      error: `Неверный пароль для аккаунта "${account.username}"! Доступ запрещён.`
    };
  }

  saveSession(account, remember);
  return {
    ok: true,
    user: {
      username: account.username,
      createdAt: account.createdAt,
      role: account.role || 'Игрок'
    }
  };
}

function changePassword(username, oldPassword, newPassword) {
  if (!newPassword || String(newPassword).length < 4) {
    return { ok: false, error: 'Новый пароль должен быть минимум 4 символа.' };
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
  return { ok: true };
}

function listRegisteredCount() {
  return readAccounts().length;
}

module.exports = {
  checkUsernameAvailability,
  getCurrentSession,
  registerAccount,
  loginAccount,
  clearSession,
  changePassword,
  listRegisteredCount
};
