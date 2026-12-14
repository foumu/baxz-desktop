const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_LOCK_PASSWORD = '123456';

function hashPassword(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), saltHex, 32).toString('hex');
  return `${saltHex}:${derived}`;
}

function verifyPasswordHash(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [saltHex, expectedHex] = storedHash.split(':');
  const actualBuf = crypto.scryptSync(String(password), saltHex, 32);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

class StorageService {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.statePath = path.join(dataDir, 'app_state.json');
    this.authPath = path.join(dataDir, 'lock_auth.json');
  }

  ensureDir() {
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  atomicWriteJson(filePath, data) {
    this.ensureDir();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
  }

  loadState() {
    if (!fs.existsSync(this.statePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
    } catch {
      return null;
    }
  }

  saveState(state) {
    // 绝不把明文锁屏密码保存到状态文件
    const clean = { ...state };
    delete clean.lockPassword;
    this.atomicWriteJson(this.statePath, clean);
    return { ok: true, savedAt: new Date().toISOString() };
  }

  ensureLockPassword() {
    if (!fs.existsSync(this.authPath)) {
      this.atomicWriteJson(this.authPath, {
        hash: hashPassword(DEFAULT_LOCK_PASSWORD),
        updatedAt: new Date().toISOString(),
      });
    }
  }

  verifyLockPassword(inputPassword) {
    this.ensureLockPassword();
    if (typeof inputPassword !== 'string' || inputPassword.length === 0) {
      return false;
    }
    try {
      const data = JSON.parse(fs.readFileSync(this.authPath, 'utf8'));
      return verifyPasswordHash(inputPassword, data.hash);
    } catch {
      return false;
    }
  }

  updateLockPassword(newPassword) {
    const trimmed = String(newPassword || '').trim();
    if (trimmed.length < 4 || trimmed.length > 32) {
      return { ok: false, message: '密码长度须为 4 ~ 32 位' };
    }
    this.atomicWriteJson(this.authPath, {
      hash: hashPassword(trimmed),
      updatedAt: new Date().toISOString(),
    });
    return { ok: true, message: '锁屏密码已更新' };
  }
}

module.exports = {
  DEFAULT_LOCK_PASSWORD,
  hashPassword,
  verifyPasswordHash,
  StorageService,
};
