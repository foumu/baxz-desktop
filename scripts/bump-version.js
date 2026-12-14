#!/usr/bin/env node
/**
 * 打包前自动递增小版本号（patch +1），并同步更新前端页面默认版本号。
 * 若某次构建不希望递增版本号，可设置环境变量 SKIP_VERSION_BUMP=1。
 */
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const indexPath = path.join(rootDir, 'src', 'renderer', 'index.html');

function bumpPatchVersion(version) {
  const match = String(version || '').trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new Error(`无法解析当前版本号: ${version}`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]) + 1;
  return `${major}.${minor}.${patch}`;
}

function main() {
  const pkgRaw = fs.readFileSync(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw);
  const prevVersion = pkg.version;

  if (process.env.SKIP_VERSION_BUMP === '1') {
    console.log(`[version] 已跳过自动递增，保持当前版本: ${prevVersion}`);
    return;
  }

  const nextVersion = bumpPatchVersion(prevVersion);
  const updatedPkgRaw = pkgRaw.replace(
    /("version"\s*:\s*")\d+\.\d+\.\d+(")/,
    `$1${nextVersion}$2`
  );
  if (updatedPkgRaw === pkgRaw) {
    throw new Error('更新 package.json 版本号失败');
  }
  fs.writeFileSync(pkgPath, updatedPkgRaw, 'utf8');

  if (fs.existsSync(indexPath)) {
    const htmlRaw = fs.readFileSync(indexPath, 'utf8');
    const updatedHtml = htmlRaw
      .replace(/(id="settingsVersionLabel"[^>]*>[^<]*?\bv)\d+\.\d+\.\d+(<)/, `$1${nextVersion}$2`)
      .replace(/(appVersion:\s*')\d+\.\d+\.\d+(')/, `$1${nextVersion}$2`);
    if (updatedHtml !== htmlRaw) {
      fs.writeFileSync(indexPath, updatedHtml, 'utf8');
    }
  }

  console.log(`[version] 小版本号已自动更新: ${prevVersion} -> ${nextVersion}`);
}

main();
