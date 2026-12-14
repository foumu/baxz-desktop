const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PRODUCT_ID = 'BAXZ-BianZhenAnJu';
const TOKEN_PREFIX = 'BAXZ1.';
const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000; // 允许 5 分钟以内的正常校时误差
const ISSUED_FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000; // 允许 24 小时跨时区误差

function normalizeMachineCode(code) {
  const cleaned = String(code || '').toUpperCase().replace(/[^A-F0-9]/g, '');
  if (cleaned.length !== 16) return String(code || '').trim().toUpperCase();
  return cleaned.match(/.{1,4}/g).join('-');
}

function canonicalizePayload(payload) {
  const ordered = {
    version: payload.version,
    product: payload.product,
    licenseId: payload.licenseId,
    machineCode: payload.machineCode,
    customerName: payload.customerName,
    edition: payload.edition,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    permanent: Boolean(payload.permanent),
    notes: payload.notes || '',
  };
  return JSON.stringify(ordered);
}

/**
 * 解析 .lic JSON 文本或 BAXZ1.<base64url> 授权码文本
 */
function parseLicenseInput(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    throw new Error('授权内容为空');
  }

  let jsonStr = trimmed;
  if (trimmed.startsWith(TOKEN_PREFIX)) {
    const b64 = trimmed.slice(TOKEN_PREFIX.length).replace(/\s+/g, '');
    jsonStr = Buffer.from(b64, 'base64url').toString('utf8');
  }

  const parsed = JSON.parse(jsonStr);
  if (!parsed || typeof parsed !== 'object' || !parsed.payload || typeof parsed.signature !== 'string') {
    throw new Error('授权数据结构不完整');
  }
  return parsed;
}

/**
 * 计算本地时间水印的防篡改校验和
 */
function computeClockMac(lastSeenMs, machineCode) {
  return crypto
    .createHmac('sha256', `BAXZ-CLOCK-${machineCode}`)
    .update(String(lastSeenMs))
    .digest('hex');
}

class LicenseService {
  constructor({ dataDir, publicKeyPem, machineCode }) {
    this.dataDir = dataDir;
    this.publicKeyPem = publicKeyPem;
    this.machineCode = normalizeMachineCode(machineCode);
    this.licenseFilePath = path.join(dataDir, 'license.lic');
    this.clockFilePath = path.join(dataDir, '.clock_guard.json');
  }

  readClockWatermark() {
    if (!fs.existsSync(this.clockFilePath)) return null;
    try {
      const data = JSON.parse(fs.readFileSync(this.clockFilePath, 'utf8'));
      const expected = computeClockMac(data.lastSeenMs, this.machineCode);
      if (typeof data.lastSeenMs !== 'number' || data.mac !== expected) {
        return { tampered: true, lastSeenMs: Infinity };
      }
      return { tampered: false, lastSeenMs: data.lastSeenMs };
    } catch {
      return { tampered: true, lastSeenMs: Infinity };
    }
  }

  updateClockWatermark(nowMs) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const existing = this.readClockWatermark();
    const nextMs = existing && !existing.tampered ? Math.max(existing.lastSeenMs, nowMs) : nowMs;
    const data = {
      lastSeenMs: nextMs,
      mac: computeClockMac(nextMs, this.machineCode),
    };
    fs.writeFileSync(this.clockFilePath, JSON.stringify(data), 'utf8');
  }

  readInstalledLicensePayload() {
    if (!fs.existsSync(this.licenseFilePath)) return null;
    try {
      const raw = fs.readFileSync(this.licenseFilePath, 'utf8');
      const parsed = parseLicenseInput(raw);
      return parsed.payload || null;
    } catch {
      return null;
    }
  }

  /**
   * 校验给定的授权文本/文件（纯校验，不落盘）
   */
  verifyRaw(rawInput, { now = new Date(), checkClock = true, allowClockReset = false } = {}) {
    const base = {
      valid: false,
      machineCode: this.machineCode,
      license: null,
      daysRemaining: 0,
    };

    let parsed;
    try {
      parsed = parseLicenseInput(rawInput);
    } catch (err) {
      return { ...base, code: 'INVALID_FORMAT', message: `授权文件格式无效：${err.message}` };
    }

    const { payload, signature } = parsed;
    if (payload.product !== PRODUCT_ID) {
      return { ...base, code: 'WRONG_PRODUCT', message: '该授权文件不属于「边镇安居」系统' };
    }

    // 1. Ed25519 公钥验签（防止任何字段被篡改）
    let sigOk = false;
    try {
      const canonical = canonicalizePayload(payload);
      const sigBuf = Buffer.from(signature, 'base64url');
      sigOk = crypto.verify(null, Buffer.from(canonical, 'utf8'), this.publicKeyPem, sigBuf);
    } catch {
      sigOk = false;
    }

    if (!sigOk) {
      return { ...base, code: 'INVALID_SIGNATURE', message: '授权签名校验失败，文件可能已被篡改或非官方签发' };
    }

    // 2. 机器码绑定校验
    const licMachine = normalizeMachineCode(payload.machineCode);
    if (licMachine !== this.machineCode) {
      return {
        ...base,
        code: 'MACHINE_MISMATCH',
        message: `机器码不匹配（授权绑定 ${licMachine}，当前设备为 ${this.machineCode}）`,
        license: payload,
      };
    }

    const nowMs = now.getTime();
    const issuedMs = Date.parse(payload.issuedAt);
    const expiresMs = Date.parse(payload.expiresAt);

    if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs)) {
      return { ...base, code: 'INVALID_DATES', message: '授权时间字段异常', license: payload };
    }

    // 3. 系统时间回拨检测
    if (checkClock) {
      if (nowMs + ISSUED_FUTURE_TOLERANCE_MS < issuedMs) {
        return {
          ...base,
          code: 'CLOCK_ROLLBACK',
          message: '检测到系统时间早于授权签发时间，请先校准本机系统日期与时间',
          license: payload,
        };
      }
      const watermark = this.readClockWatermark();
      if (watermark) {
        if (watermark.tampered) {
          // 管理员针对当前设备重新签发了新授权（或本机无同机器码旧授权）时，允许激活流程重建本地时间水印，
          // 避免因机器码变化、跨机拷贝数据目录或旧水印损坏导致新授权无法导入死锁；
          // 但禁止通过破坏水印后重放同一份旧授权来绕过校验。
          let canReset = false;
          if (allowClockReset) {
            const installed = this.readInstalledLicensePayload();
            if (!installed) {
              canReset = true;
            } else {
              const installedMachine = normalizeMachineCode(installed.machineCode);
              canReset = installedMachine !== this.machineCode || installed.licenseId !== payload.licenseId;
            }
          }
          if (!canReset) {
            return {
              ...base,
              code: 'CLOCK_TAMPERED',
              message: '检测到本地时间校验记录异常，请联系管理员重新核验授权',
              license: payload,
            };
          }
        } else if (nowMs + CLOCK_ROLLBACK_TOLERANCE_MS < watermark.lastSeenMs) {
          return {
            ...base,
            code: 'CLOCK_ROLLBACK',
            message: '检测到本机系统时间被回调，请将系统时间恢复准确后再启动软件',
            license: payload,
          };
        }
      }
    }

    // 4. 有效期校验
    if (!payload.permanent && nowMs > expiresMs) {
      return {
        ...base,
        code: 'EXPIRED',
        message: `软件授权已于 ${payload.expiresAt.slice(0, 10)} 到期，请联系管理员续期`,
        license: payload,
        daysRemaining: 0,
      };
    }

    const daysRemaining = payload.permanent
      ? 99999
      : Math.max(1, Math.ceil((expiresMs - nowMs) / (24 * 60 * 60 * 1000)));

    return {
      valid: true,
      code: 'VALID',
      message: '授权有效',
      machineCode: this.machineCode,
      license: payload,
      daysRemaining,
    };
  }

  /**
   * 校验当前已安装的本地授权
   */
  getStatus(now = new Date()) {
    if (!fs.existsSync(this.licenseFilePath)) {
      return {
        valid: false,
        code: 'NOT_ACTIVATED',
        message: '当前设备尚未激活，请导入授权文件 (.lic) 或输入授权码',
        machineCode: this.machineCode,
        license: null,
        daysRemaining: 0,
      };
    }

    try {
      const raw = fs.readFileSync(this.licenseFilePath, 'utf8');
      const result = this.verifyRaw(raw, { now, checkClock: true });
      if (result.valid) {
        this.updateClockWatermark(now.getTime());
      }
      return result;
    } catch (err) {
      return {
        valid: false,
        code: 'READ_ERROR',
        message: `读取本地授权文件失败：${err.message}`,
        machineCode: this.machineCode,
        license: null,
        daysRemaining: 0,
      };
    }
  }

  /**
   * 安装并激活授权（校验通过后写入本机数据目录）
   */
  activate(rawInput, now = new Date()) {
    const result = this.verifyRaw(rawInput, { now, checkClock: true, allowClockReset: true });
    if (!result.valid) {
      return result;
    }

    fs.mkdirSync(this.dataDir, { recursive: true });
    const parsed = parseLicenseInput(rawInput);
    fs.writeFileSync(this.licenseFilePath, JSON.stringify(parsed, null, 2), 'utf8');
    this.updateClockWatermark(now.getTime());
    return result;
  }
}

module.exports = {
  PRODUCT_ID,
  TOKEN_PREFIX,
  normalizeMachineCode,
  canonicalizePayload,
  parseLicenseInput,
  LicenseService,
};
