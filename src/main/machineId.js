const crypto = require('crypto');
const os = require('os');
const { execSync } = require('child_process');
const fs = require('fs');

const HWID_SALT = 'BAXZ-BIANZHENANJU-HWID-V1';

function safeExec(command, timeoutMs = 1500) {
  try {
    return execSync(command, {
      encoding: 'utf8',
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
  } catch {
    return '';
  }
}

function parseWmicValue(output) {
  if (!output) return '';
  const lines = output
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  return lines.length >= 2 ? lines[1] : '';
}

function getWindowsHardwareParts() {
  const parts = [];

  // 1. Windows 注册表 MachineGuid（毫秒级，重装系统前稳定不变）
  const regOut = safeExec('reg query "HKLM\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid', 3000);
  const regMatch = regOut.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
  if (regMatch && regMatch[1]) {
    parts.push('MG:' + regMatch[1].trim().toLowerCase());
  }

  // 2. 合并单次获取主板/BIOS UUID 与序列号（放宽超时避免低配/刚开机时 PowerShell 冷启动超时导致机器码漂移）
  let uuid = '';
  let boardSerial = '';
  const psOut = safeExec(
    'powershell -NoProfile -NonInteractive -Command "$u=(Get-CimInstance Win32_ComputerSystemProduct).UUID; $b=(Get-CimInstance Win32_BaseBoard).SerialNumber; Write-Output ($u + \'|\' + $b)"',
    8000
  );
  if (psOut) {
    [uuid = '', boardSerial = ''] = psOut.split('|').map(s => s.trim());
  }

  // 3. 若 PowerShell 不可用或超时，回退到 wmic 获取相同硬件字段，保证机器码一致
  if (!uuid) {
    uuid = parseWmicValue(safeExec('wmic csproduct get uuid', 3000));
  }
  if (!boardSerial) {
    boardSerial = parseWmicValue(safeExec('wmic baseboard get serialnumber', 3000));
  }

  if (uuid && !/^0+$/.test(uuid.replace(/-/g, '')) && !/^f+$/i.test(uuid.replace(/-/g, ''))) {
    parts.push('UUID:' + uuid.toLowerCase());
  }
  if (boardSerial && !/default|to be filled|none|o\.e\.m/i.test(boardSerial)) {
    parts.push('MB:' + boardSerial.toLowerCase());
  }

  return parts;
}

function getMacHardwareParts() {
  const parts = [];
  const out = safeExec('ioreg -rd1 -c IOPlatformExpertDevice');
  const match = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
  if (match && match[1]) {
    parts.push('MACUUID:' + match[1].trim().toLowerCase());
  }
  return parts;
}

function getLinuxHardwareParts() {
  const parts = [];
  for (const p of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
    if (fs.existsSync(p)) {
      const id = fs.readFileSync(p, 'utf8').trim();
      if (id) {
        parts.push('LINID:' + id.toLowerCase());
        break;
      }
    }
  }
  return parts;
}

function getFallbackParts() {
  const parts = [];
  const ifaces = os.networkInterfaces();
  const macs = [];
  for (const list of Object.values(ifaces)) {
    for (const item of list || []) {
      if (!item.internal && item.mac && item.mac !== '00:00:00:00:00:00') {
        macs.push(item.mac.toLowerCase());
      }
    }
  }
  if (macs.length > 0) {
    parts.push('MACS:' + [...new Set(macs)].sort().join(','));
  }
  parts.push('HOST:' + os.hostname().toLowerCase());
  return parts;
}

let cachedMachineCode = null;

/**
 * 计算并缓存本机 16 位十六进制机器码（XXXX-XXXX-XXXX-XXXX）
 */
function getMachineCode() {
  if (cachedMachineCode) return cachedMachineCode;

  let parts = [];
  if (process.platform === 'win32') {
    parts = getWindowsHardwareParts();
  } else if (process.platform === 'darwin') {
    parts = getMacHardwareParts();
  } else {
    parts = getLinuxHardwareParts();
  }

  if (parts.length === 0) {
    parts = getFallbackParts();
  }

  const cpus = os.cpus() || [];
  const cpuModel = cpus[0] ? cpus[0].model.trim().toLowerCase() : '';
  parts.push('ARCH:' + os.arch());
  if (cpuModel) parts.push('CPU:' + cpuModel);

  const hash = crypto
    .createHash('sha256')
    .update(HWID_SALT + '|' + parts.join('|'))
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();

  cachedMachineCode = hash.match(/.{1,4}/g).join('-');
  return cachedMachineCode;
}

module.exports = {
  getMachineCode,
};
