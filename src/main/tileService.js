const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

/**
 * 本地离线地图瓦片金字塔存储服务
 * 将超高清大图（20MB+）的切片独立存放在 userData/data/map_tiles/ 目录，
 * 与 app_state.json 彻底解耦，避免大 Base64 拖慢状态保存与内存溢出。
 */
class TileService {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.tilesRoot = path.join(dataDir, 'map_tiles');
    this.activeMetaFile = path.join(this.tilesRoot, 'active.json');
  }

  ensureRoot() {
    fs.mkdirSync(this.tilesRoot, { recursive: true });
  }

  sanitizeId(id) {
    return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  }

  sanitizeRelPath(relPath) {
    const norm = path.posix.normalize(String(relPath || '').replace(/\\/g, '/'));
    if (!norm || norm.startsWith('..') || path.posix.isAbsolute(norm)) {
      throw new Error('非法的瓦片相对路径');
    }
    return norm;
  }

  beginBuild(mapId) {
    this.ensureRoot();
    const safeId = this.sanitizeId(mapId);
    if (!safeId) throw new Error('无效的地图标识');
    const dir = path.join(this.tilesRoot, safeId);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    return { ok: true, mapId: safeId };
  }

  writeTile(mapId, relPath, tileData) {
    const safeId = this.sanitizeId(mapId);
    const safeRel = this.sanitizeRelPath(relPath);
    if (!safeId) throw new Error('无效的地图标识');
    const fullPath = path.join(this.tilesRoot, safeId, safeRel);
    const resolvedRoot = path.resolve(this.tilesRoot, safeId);
    if (!path.resolve(fullPath).startsWith(resolvedRoot + path.sep)) {
      throw new Error('瓦片路径越界');
    }
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    let buf;
    if (Buffer.isBuffer(tileData)) {
      buf = tileData;
    } else if (ArrayBuffer.isView(tileData)) {
      buf = Buffer.from(tileData.buffer, tileData.byteOffset, tileData.byteLength);
    } else if (tileData instanceof ArrayBuffer) {
      buf = Buffer.from(tileData);
    } else {
      const raw = String(tileData || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
      buf = Buffer.from(raw, 'base64');
    }
    fs.writeFileSync(fullPath, buf);
    return { ok: true };
  }

  finishBuild(mapId, meta) {
    this.ensureRoot();
    const safeId = this.sanitizeId(mapId);
    const dir = path.join(this.tilesRoot, safeId);
    if (!fs.existsSync(dir)) {
      throw new Error('瓦片构建目录不存在');
    }
    const finalMeta = {
      ...meta,
      mapId: safeId,
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(finalMeta, null, 2), 'utf8');
    fs.writeFileSync(this.activeMetaFile, JSON.stringify(finalMeta, null, 2), 'utf8');

    // 清理旧的瓦片目录，节省磁盘空间
    for (const entry of fs.readdirSync(this.tilesRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== safeId) {
        fs.rmSync(path.join(this.tilesRoot, entry.name), { recursive: true, force: true });
      }
    }

    return {
      ok: true,
      meta: {
        ...finalMeta,
        baseUrl: pathToFileURL(dir).href,
      },
    };
  }

  getActiveMeta() {
    try {
      if (!fs.existsSync(this.activeMetaFile)) return null;
      const meta = JSON.parse(fs.readFileSync(this.activeMetaFile, 'utf8'));
      const safeId = this.sanitizeId(meta.mapId);
      const dir = path.join(this.tilesRoot, safeId);
      const overviewFile = this.sanitizeRelPath(meta.overviewFile || 'overview.jpg');
      if (!safeId || !fs.existsSync(path.join(dir, overviewFile))) return null;
      return {
        ...meta,
        overviewFile,
        tileExt: meta.tileExt || 'jpg',
        baseUrl: pathToFileURL(dir).href,
      };
    } catch {
      return null;
    }
  }

  clearTiles() {
    try {
      fs.rmSync(this.tilesRoot, { recursive: true, force: true });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }
}

module.exports = { TileService };
