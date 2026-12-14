const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { getMachineCode } = require('../src/main/machineId');
const { LicenseService } = require('../src/main/licenseService');
const { StorageService } = require('../src/main/storageService');
const { TileService } = require('../src/main/tileService');
const { PUBLIC_KEY_PEM } = require('../src/main/publicKey');
const { buildTemplateBuffer, buildExportBuffer, buildResidentsExportBuffer, parseExcelBuffer, mergeHouseholdsIncremental } = require('../src/main/excelService');
const { PRIVATE_KEY_PATH } = require('../license-generator/src/keygen');
const { signLicense } = require('../license-generator/src/signer');

const PRIVATE_KEY_PEM = fs.readFileSync(PRIVATE_KEY_PATH, 'utf8');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'baxz-test-'));
}

test('纯离线检查：客户端与签发工具页面不含任何外部 http/https 资源引用', () => {
  const files = [
    path.resolve(__dirname, '../src/renderer/index.html'),
    path.resolve(__dirname, '../license-generator/src/index.html'),
  ];
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    const matches = content.match(/https?:\/\/[^\s"'<>]+/g) || [];
    assert.deepEqual(matches, [], `${f} 不应包含外部链接`);
  }
});

test('客户端不包含私钥文件引用', () => {
  const pubJs = fs.readFileSync(path.resolve(__dirname, '../src/main/publicKey.js'), 'utf8');
  assert.ok(pubJs.includes('BEGIN PUBLIC KEY'));
  assert.ok(!pubJs.includes('PRIVATE KEY'));
});

test('硬件机器码格式规范且同一设备保持稳定', () => {
  const c1 = getMachineCode();
  const c2 = getMachineCode();
  assert.match(c1, /^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
  assert.equal(c1, c2);
});

test('Ed25519 离线授权：.lic 文件与文本授权码均能正常激活', () => {
  const dir = makeTempDir();
  const mc = '3CE7-2EC0-94D6-F10D';
  const svc = new LicenseService({ dataDir: dir, publicKeyPem: PUBLIC_KEY_PEM, machineCode: mc });

  assert.equal(svc.getStatus().valid, false);
  assert.equal(svc.getStatus().code, 'NOT_ACTIVATED');

  const signed = signLicense({
    machineCode: mc,
    customerName: '帕里镇',
    edition: '标准版',
    validDays: 365,
    privateKeyPem: PRIVATE_KEY_PEM,
  });

  // 方式一：通过 .lic 内容激活
  const res1 = svc.activate(signed.licFileContent);
  assert.equal(res1.valid, true);
  assert.equal(res1.license.customerName, '帕里镇');
  assert.ok(res1.daysRemaining >= 364);

  // 方式二：通过 BAXZ1. 授权码激活
  const dir2 = makeTempDir();
  const svc2 = new LicenseService({ dataDir: dir2, publicKeyPem: PUBLIC_KEY_PEM, machineCode: mc });
  const res2 = svc2.activate(signed.token);
  assert.equal(res2.valid, true);
  assert.equal(svc2.getStatus().valid, true);
});

test('防盗版校验：篡改字段、换机拷贝、过期与时间回拨均被拒绝', () => {
  const mc = 'ABCD-1234-EF56-7890';
  const now = new Date('2026-12-01T10:00:00.000Z');
  const signed = signLicense({
    machineCode: mc,
    customerName: '帕里镇',
    validDays: 30,
    privateKeyPem: PRIVATE_KEY_PEM,
    now,
  });

  // 1. 篡改有效期/永久标志 -> 验签失败
  const tampered = JSON.parse(signed.licFileContent);
  tampered.payload.permanent = true;
  const svc = new LicenseService({ dataDir: makeTempDir(), publicKeyPem: PUBLIC_KEY_PEM, machineCode: mc });
  assert.equal(svc.verifyRaw(JSON.stringify(tampered), { now }).code, 'INVALID_SIGNATURE');

  // 2. 拷贝到另一台机器 -> 机器码不匹配
  const otherPc = new LicenseService({
    dataDir: makeTempDir(),
    publicKeyPem: PUBLIC_KEY_PEM,
    machineCode: '1111-2222-3333-4444',
  });
  assert.equal(otherPc.verifyRaw(signed.licFileContent, { now }).code, 'MACHINE_MISMATCH');

  // 3. 超过有效期 -> 过期拒绝
  const afterExpire = new Date('2027-01-15T00:00:00.000Z');
  assert.equal(svc.verifyRaw(signed.licFileContent, { now: afterExpire }).code, 'EXPIRED');

  // 4. 激活后将系统时间回调 2 天 -> 时间回拨拦截
  const activated = svc.activate(signed.licFileContent, now);
  assert.equal(activated.valid, true);
  const rolledBack = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  assert.equal(svc.getStatus(rolledBack).code, 'CLOCK_ROLLBACK');
});

test('本地时间水印异常时：拒绝重放旧授权，允许管理员重新签发的新授权恢复激活', () => {
  const dir = makeTempDir();
  const oldMc = 'AAAA-1111-BBBB-2222';
  const newMc = 'CCCC-3333-DDDD-4444';
  const now = new Date('2026-12-08T10:00:00.000Z');

  // 1. 先以旧机器码激活，写入绑定旧机器码的 .clock_guard.json
  const oldSvc = new LicenseService({ dataDir: dir, publicKeyPem: PUBLIC_KEY_PEM, machineCode: oldMc });
  const oldSigned = signLicense({
    machineCode: oldMc,
    customerName: '帕里镇',
    validDays: 365,
    privateKeyPem: PRIVATE_KEY_PEM,
    now,
  });
  assert.equal(oldSvc.activate(oldSigned.token, now).valid, true);

  // 2. 模拟机器码变更或跨机拷贝数据目录：当前设备变为 newMc
  const newSvc = new LicenseService({ dataDir: dir, publicKeyPem: PUBLIC_KEY_PEM, machineCode: newMc });
  assert.equal(newSvc.getStatus(now).code, 'MACHINE_MISMATCH');

  // 管理员针对 newMc 重新签发新授权，导入应能成功并自动重建 .clock_guard.json
  const reissued = signLicense({
    machineCode: newMc,
    customerName: '帕里镇',
    validDays: 365,
    privateKeyPem: PRIVATE_KEY_PEM,
    now,
  });
  const reactivated = newSvc.activate(reissued.token, now);
  assert.equal(reactivated.valid, true);
  assert.equal(newSvc.getStatus(now).valid, true);

  // 3. 同一机器上若人为篡改 .clock_guard.json：getStatus 与重放同一份旧授权均应拒绝
  fs.writeFileSync(path.join(dir, '.clock_guard.json'), '{"lastSeenMs":1,"mac":"bad"}', 'utf8');
  assert.equal(newSvc.getStatus(now).code, 'CLOCK_TAMPERED');
  assert.equal(newSvc.activate(reissued.token, now).code, 'CLOCK_TAMPERED');

  // 4. 管理员重新签发一份新的 licenseId 授权码后，可恢复激活并修复水印
  const reissued2 = signLicense({
    machineCode: newMc,
    customerName: '帕里镇',
    validDays: 365,
    privateKeyPem: PRIVATE_KEY_PEM,
    now,
  });
  assert.notEqual(reissued2.licenseObject.payload.licenseId, reissued.licenseObject.payload.licenseId);
  assert.equal(newSvc.activate(reissued2.token, now).valid, true);
  assert.equal(newSvc.getStatus(now).valid, true);
});

test('本地持久化与锁屏密码加盐哈希校验', () => {
  const dir = makeTempDir();
  const store = new StorageService(dir);
  store.ensureLockPassword();

  // 默认密码 123456 有效，空密码和错误密码拒绝
  assert.equal(store.verifyLockPassword('123456'), true);
  assert.equal(store.verifyLockPassword(''), false);
  assert.equal(store.verifyLockPassword('000000'), false);

  // 更新密码
  assert.equal(store.updateLockPassword('123').ok, false);
  assert.equal(store.updateLockPassword('889900').ok, true);
  assert.equal(store.verifyLockPassword('123456'), false);
  assert.equal(store.verifyLockPassword('889900'), true);

  // 状态持久化且不保存明文密码
  store.saveState({ systemName: '边镇安居', lockPassword: 'leak', households: [{ id: 'PZ-001' }] });
  const loaded = store.loadState();
  assert.equal(loaded.systemName, '边镇安居');
  assert.equal(loaded.households.length, 1);
  assert.equal('lockPassword' in loaded, false);
});

test('Excel 模板生成、导入解析（按户归并与多标签）与全量导出闭环', () => {
  const tplBuf = buildTemplateBuffer('帕里镇');
  assert.ok(Buffer.isBuffer(tplBuf) && tplBuf.length > 1000);

  // 用实时生成的模板直接导入，验证格式 100% 一致
  const imported = parseExcelBuffer(tplBuf);
  assert.equal(imported.totalHouseholds, 2);
  assert.equal(imported.totalMembers, 3);
  assert.equal(imported.households[0].id, 'PZ-001');
  assert.equal(imported.households[0].hasCamera, true);
  assert.equal(imported.households[1].hasCamera, false);
  assert.equal(imported.households[0].members.length, 2);
  assert.deepEqual(imported.households[0].members[0].tags, ['党员', '护边员']);
  assert.equal(imported.households[0].members[0].vehicleType, '皮卡车');
  assert.equal(imported.households[0].members[0].plateNumber, '藏D·88210');
  assert.deepEqual(imported.households[0].members[0].skills, ['汽车维修', '电工']);
  assert.ok(imported.households[0].members[0].bio.includes('车辆检修'));

  // 全量导出后再导入，数据无损
  const expBuf = buildExportBuffer(imported.households, '帕里镇');
  assert.ok(Buffer.isBuffer(expBuf) && expBuf.length > 1000);
  const reimported = parseExcelBuffer(expBuf);
  assert.equal(reimported.totalHouseholds, 2);
  assert.equal(reimported.totalMembers, 3);
  assert.equal(reimported.households[0].hasCamera, true);
  assert.equal(reimported.households[0].members[0].vehicleType, '皮卡车');
  assert.deepEqual(reimported.households[0].members[0].skills, ['汽车维修', '电工']);
  assert.equal(reimported.households[1].owner, '次仁多吉');

  // 增量合并：同户号原地更新并保留已有照片，新户号追加，未涉及的原有房屋完整保留
  const existing = [
    { id: 'PZ-001', owner: '旧户主', group: '华彩区', x: 10, y: 20, photos: ['data:image/jpeg;base64,old'], photoUrl: 'data:image/jpeg;base64,old', members: [] },
    { id: 'PZ-999', owner: '保留户', group: '华泰区', x: 60, y: 60, photos: [], photoUrl: null, members: [{ name: '保留户', relation: '户主' }] },
  ];
  const merged = mergeHouseholdsIncremental(existing, imported.households);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.updatedCount, 1);
  assert.equal(merged.households.length, 3);
  assert.equal(merged.households[0].id, 'PZ-001');
  assert.equal(merged.households[0].owner, '扎西顿珠');
  assert.deepEqual(merged.households[0].photos, ['data:image/jpeg;base64,old']);
  assert.equal(merged.households[1].id, 'PZ-999');
  assert.equal(merged.households[2].id, 'PZ-002');
});

test('本地瓦片金字塔存储：写入、切换清理旧目录、路径防穿越与清除', () => {
  const dir = makeTempDir();
  const tiles = new TileService(dir);
  assert.equal(tiles.getActiveMeta(), null);

  const tinyJpg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

  // 构建第一套瓦片
  tiles.beginBuild('map_1');
  tiles.writeTile('map_1', 'overview.jpg', tinyJpg);
  tiles.writeTile('map_1', 'z0/0_0.jpg', tinyJpg);
  const res1 = tiles.finishBuild('map_1', {
    originalWidth: 8000,
    originalHeight: 6000,
    overviewWidth: 2048,
    overviewHeight: 1536,
    tileSize: 512,
    levels: [{ z: 0, width: 4000, height: 3000, cols: 8, rows: 6 }],
  });
  assert.equal(res1.ok, true);
  assert.ok(res1.meta.baseUrl.startsWith('file://'));
  assert.equal(tiles.getActiveMeta().mapId, 'map_1');

  // 路径穿越拦截
  assert.throws(() => tiles.writeTile('map_1', '../evil.jpg', tinyJpg));

  // 构建第二套瓦片应自动清理第一套目录
  tiles.beginBuild('map_2');
  tiles.writeTile('map_2', 'overview.jpg', tinyJpg);
  tiles.finishBuild('map_2', { originalWidth: 4000, originalHeight: 3000, overviewWidth: 2048, overviewHeight: 1536, tileSize: 512, levels: [] });
  assert.equal(tiles.getActiveMeta().mapId, 'map_2');
  assert.equal(fs.existsSync(path.join(dir, 'map_tiles', 'map_1')), false);

  // 清除瓦片
  tiles.clearTiles();
  assert.equal(tiles.getActiveMeta(), null);
});

test('本地瓦片服务支持 WebP/PNG 二进制写入并向后兼容旧版 JPG', () => {
  const dir = makeTempDir();
  const tiles = new TileService(dir);
  const tinyWebpBytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

  // 通过二进制 Uint8Array 写入 WebP 全览图与 1024px 瓦片
  tiles.beginBuild('map_webp');
  tiles.writeTile('map_webp', 'overview.webp', tinyWebpBytes);
  tiles.writeTile('map_webp', 'z0/0_0.webp', tinyWebpBytes);
  const res = tiles.finishBuild('map_webp', {
    originalWidth: 16000,
    originalHeight: 12000,
    overviewWidth: 2048,
    overviewHeight: 1536,
    overviewFile: 'overview.webp',
    tileExt: 'webp',
    tileSize: 1024,
    levels: [{ z: 0, width: 16000, height: 12000, cols: 16, rows: 12 }],
  });
  assert.equal(res.ok, true);
  const active = tiles.getActiveMeta();
  assert.equal(active.mapId, 'map_webp');
  assert.equal(active.overviewFile, 'overview.webp');
  assert.equal(active.tileExt, 'webp');
  assert.equal(active.tileSize, 1024);
  const savedBuf = fs.readFileSync(path.join(dir, 'map_tiles', 'map_webp', 'z0', '0_0.webp'));
  assert.deepEqual(new Uint8Array(savedBuf), tinyWebpBytes);

  // 同时校验 Buffer 与 ArrayBuffer 直接写入
  const ab = new ArrayBuffer(4);
  new Uint8Array(ab).set([1, 2, 3, 4]);
  tiles.writeTile('map_webp', 'z0/1_0.webp', ab);
  assert.deepEqual(Array.from(fs.readFileSync(path.join(dir, 'map_tiles', 'map_webp', 'z0', '1_0.webp'))), [1, 2, 3, 4]);
  tiles.writeTile('map_webp', 'z0/2_0.webp', Buffer.from([5, 6, 7, 8]));
  assert.deepEqual(Array.from(fs.readFileSync(path.join(dir, 'map_tiles', 'map_webp', 'z0', '2_0.webp'))), [5, 6, 7, 8]);
});

test('前端地图高清瓦片、显示中心点标记与 IPC 通道一致性校验', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../src/renderer/index.html'), 'utf8');
  const preloadJs = fs.readFileSync(path.resolve(__dirname, '../src/main/preload.js'), 'utf8');
  const mainJs = fs.readFileSync(path.resolve(__dirname, '../src/main/main.js'), 'utf8');

  // 1. 内联 JS 语法完整校验
  const scriptBlocks = html.match(/<script>([\s\S]*?)<\/script>/g) || [];
  assert.ok(scriptBlocks.length >= 1);
  for (const block of scriptBlocks) {
    new Function(block.replace(/^<script>|<\/script>$/g, ''));
  }

  // 2. preload.js 暴露的所有 ipcRenderer.invoke 通道都在 main.js 中注册了 ipcMain.handle
  const invokedChannels = [...preloadJs.matchAll(/ipcRenderer\.invoke\(\s*'([^']+)'/g)].map(m => m[1]);
  const handledChannels = new Set([...mainJs.matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)].map(m => m[1]));
  assert.ok(invokedChannels.length > 0);
  for (const ch of invokedChannels) {
    assert.ok(handledChannels.has(ch), `IPC 通道未在 main.js 注册: ${ch}`);
  }

  // 3. 校验关键 DOM 与地图清晰度/中心点逻辑完整存在
  for (const requiredToken of [
    'id="mapRasterLayer"',
    'id="tileOverlayLayer"',
    'id="mapCenterLayer"',
    'id="mapCenterBtn"',
    'function positionTileNode',
    'function syncRasterLayerTransform',
    'function animateMapTo',
    'function canvasToUint8Array',
    'function buildAndSaveTilePyramid',
    'function updateVisibleTiles',
    'function normalizeMapCenter',
    'function getEffectiveMapCenter',
    'function renderMapCenterMarker',
    'function togglePickMapCenterMode',
    'function startPickMapCenter',
    'function setCurrentViewportAsMapCenter',
    'function clearMapCenter',
  ]) {
    assert.ok(html.includes(requiredToken), `缺少必要实现标记: ${requiredToken}`);
  }
  // 防止 #mapWorld 误加 will-change-transform 导致禁用硬件加速环境下高倍缩放发糊
  assert.ok(!/id="mapWorld"[^>]*will-change-transform/.test(html), '#mapWorld 不应带有 will-change-transform');
  // 校验最高清 1:1 瓦片层使用无损 WebP 1.0 编码
  assert.ok(html.includes('const tileQuality = lv.isTopLevel ? 1.0 : 0.95;'), '最高清瓦片层应启用 WebP 1.0 无损编码');

  // 4. StorageService 持久化 mapCenter 与 defaultMapScale 往返校验
  const dir = makeTempDir();
  const store = new StorageService(dir);
  store.saveState({
    systemName: '边镇安居',
    defaultMapScale: 2.5,
    mapCenter: { x: 28.4, y: 67.2 },
    households: [],
  });
  const loaded = store.loadState();
  assert.equal(loaded.defaultMapScale, 2.5);
  assert.deepEqual(loaded.mapCenter, { x: 28.4, y: 67.2 });
});

test('花名册导出字段严格单列且无标签成员不强制注入默认标签', () => {
  const XLSX = require('xlsx');
  const buf = buildResidentsExportBuffer([
    {
      group: '华彩区',
      houseId: 'PZ-001',
      hasCamera: true,
      owner: '次仁卓玛',
      relation: '户主',
      name: '次仁卓玛',
      idCard: '542300198004120011',
      tagsDisplay: '',
      vehicleType: '皮卡车',
      plateNumber: '藏D·88210',
      skillsDisplay: '',
      bio: '',
    },
  ], '帕里镇');
  const wb = XLSX.read(buf, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
  assert.deepEqual(rows[0], ['序号', '所属区域', '户号', '是否安装监控', '户主姓名', '与户主关系', '成员姓名', '身份证号', '成员标签', '车辆类型', '车牌号', '专业技能', '简介']);
  assert.equal(rows[1][2], 'PZ-001');
  assert.equal(rows[1][3], '是');
  assert.equal(rows[1][4], '次仁卓玛');
  assert.equal(rows[1][8], '');
  assert.equal(rows[1][9], '皮卡车');
  assert.equal(rows[1][10], '藏D·88210');

  // 验证无标签成员全量导出再导入不会产生“普通”或“群众”幽灵标签
  const expBuf = buildExportBuffer([
    { id: 'PZ-010', group: '华彩区', owner: '索朗', hasCamera: false, x: 50, y: 50, tags: [], members: [{ name: '索朗', relation: '户主', idCard: '', tags: [], tag: '' }] },
  ], '帕里镇');
  const parsed = parseExcelBuffer(expBuf);
  assert.deepEqual(parsed.households[0].tags, []);
  assert.deepEqual(parsed.households[0].members[0].tags, []);
  assert.equal(parsed.households[0].members[0].tag, '');
});

test('Windows 清空本地数据脚本与英文安装/进程/数据路径配置校验', () => {
  const batPath = path.resolve(__dirname, '../scripts/清空本地数据.bat');
  const content = fs.readFileSync(batPath, 'utf8');

  // Windows 批处理必须使用 CRLF 换行
  assert.ok(content.includes('\r\n'));
  assert.equal(content.replace(/\r\n/g, '').includes('\n'), false);

  // 校验仅使用英文进程名 baxz.exe 与英文数据目录 baxz\data
  assert.ok(content.includes('IMAGENAME eq baxz.exe'));
  assert.ok(content.includes("Join-Path $appData 'baxz\\data'"));

  // 校验核心清空字段与瓦片目录删除逻辑
  assert.ok(content.includes('app_state.json'));
  assert.ok(content.includes('map_tiles'));
  assert.ok(content.includes("lastBackupTime = ''"));
  assert.ok(content.includes('tags = @()'));
  assert.ok(content.includes('households = @()'));
  assert.ok(content.includes('mapZones = @()'));
  assert.ok(content.includes('customMapDataUrl = $emptyMapUrl'));

  // 校验内嵌 Base64 中文常量与空白底图 SVG 可正确解码
  assert.equal(Buffer.from('6L656ZWH5a6J5bGF', 'base64').toString('utf8'), '边镇安居');
  assert.equal(Buffer.from('5biV6YeM6ZWH', 'base64').toString('utf8'), '帕里镇');
  const svgMatch = content.match(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/);
  assert.ok(svgMatch);
  const decodedSvg = Buffer.from(svgMatch[1], 'base64').toString('utf8');
  assert.ok(decodedSvg.includes('<svg') && decodedSvg.includes('暂无实景底图'));

  // 校验执行完成后固定重命名为 %~nx0.lock（去掉 .lock 尾巴即可再次使用）
  assert.ok(content.includes('ren "%~f0" "%~nx0.lock"'));

  // 校验安装目录与 Electron userData 目录均为纯英文
  const nsh = fs.readFileSync(path.resolve(__dirname, '../build/installer.nsh'), 'utf8');
  assert.ok(nsh.includes('$LOCALAPPDATA\\Programs\\BAXZ'));
  assert.ok(nsh.includes('$PROGRAMFILES64\\BAXZ'));
  const mainJs = fs.readFileSync(path.resolve(__dirname, '../src/main/main.js'), 'utf8');
  assert.ok(mainJs.includes("app.setPath('userData', path.join(app.getPath('appData'), 'baxz'))"));
});

test('花名册导出再导入与缺户号导入不会重复生成两套房屋编号', () => {
  const existing = [
    {
      id: 'PZ-007',
      owner: '格桑次仁',
      group: '华康区',
      hasCamera: true,
      x: 60.2,
      y: 46.5,
      photos: ['data:image/jpeg;base64,p1'],
      photoUrl: 'data:image/jpeg;base64,p1',
      tags: ['护边员'],
      members: [
        { name: '格桑次仁', relation: '户主', idCard: '542300198001010011', tags: ['护边员'] },
        { name: '卓玛', relation: '配偶', idCard: '542300198202020022', tags: [] },
      ],
    },
  ];

  // 1. 花名册导出的表（列名为“所属房屋”且带“(已装监控)”）重新导入时，应还原为原户号 PZ-007 并保留 2 人，不生成 H-001
  const rosterBuf = buildResidentsExportBuffer([
    {
      group: '华康区',
      houseDisplay: 'PZ-007 (已装监控)',
      owner: '格桑次仁',
      relation: '户主',
      name: '格桑次仁',
      idCard: '542300198001010011',
      tagsDisplay: '护边员',
      vehicleDisplay: '皮卡车（藏D·88210）',
      skillsDisplay: '驾驶',
      bio: '',
    },
    {
      group: '华康区',
      houseDisplay: 'PZ-007 (已装监控)',
      owner: '格桑次仁',
      relation: '配偶',
      name: '卓玛',
      idCard: '542300198202020022',
      tagsDisplay: '',
      vehicleDisplay: '',
      skillsDisplay: '',
      bio: '',
    },
  ], '帕里镇');

  const parsedRoster = parseExcelBuffer(rosterBuf, existing);
  assert.equal(parsedRoster.totalHouseholds, 1);
  assert.equal(parsedRoster.households[0].id, 'PZ-007');
  assert.equal(parsedRoster.households[0].hasCamera, true);
  assert.equal(parsedRoster.households[0].members.length, 2);
  assert.equal(parsedRoster.households[0].members[0].vehicleType, '皮卡车');
  assert.equal(parsedRoster.households[0].members[0].plateNumber, '藏D·88210');

  const mergedRoster = mergeHouseholdsIncremental(existing, parsedRoster.households);
  assert.equal(mergedRoster.addedCount, 0);
  assert.equal(mergedRoster.updatedCount, 1);
  assert.equal(mergedRoster.households.length, 1);
  assert.equal(mergedRoster.households[0].id, 'PZ-007');
  assert.deepEqual(mergedRoster.households[0].photos, ['data:image/jpeg;base64,p1']);

  // 2. 表格中户号留空时，按户主+区域/身份证号匹配已有户号，同样不生成 H-001 重复户
  const XLSX = require('xlsx');
  const wbNoId = XLSX.utils.book_new();
  const wsNoId = XLSX.utils.aoa_to_sheet([
    ['所属区域', '户主姓名', '成员姓名', '与户主关系', '身份证号', '成员标签'],
    ['华康区', '格桑次仁', '格桑次仁', '户主', '542300198001010011', '护边员'],
    ['华康区', '格桑次仁', '卓玛', '配偶', '542300198202020022', ''],
  ]);
  XLSX.utils.book_append_sheet(wbNoId, wsNoId, '居民');
  const noIdBuf = XLSX.write(wbNoId, { type: 'buffer', bookType: 'xlsx' });
  const parsedNoId = parseExcelBuffer(noIdBuf, existing);
  assert.equal(parsedNoId.totalHouseholds, 1);
  assert.equal(parsedNoId.households[0].id, 'PZ-007');
  assert.equal(parsedNoId.households[0].members.length, 2);
});
