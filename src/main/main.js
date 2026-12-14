const { app, BrowserWindow, ipcMain, dialog, clipboard, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const { getMachineCode } = require('./machineId');
const { LicenseService } = require('./licenseService');
const { StorageService } = require('./storageService');
const { TileService } = require('./tileService');
const { PUBLIC_KEY_PEM } = require('./publicKey');
const { buildTemplateBuffer, buildExportBuffer, buildResidentsExportBuffer, parseExcelFile, mergeHouseholdsIncremental } = require('./excelService');

// 统一使用纯英文用户数据目录（%APPDATA%\baxz），避免中文路径带来的兼容问题
app.setPath('userData', path.join(app.getPath('appData'), 'baxz'));

// 禁用硬件加速，避免 Windows 10 办公机及 Parallels/VMware 虚拟机中 GPU 进程崩溃导致窗口不显示
app.disableHardwareAcceleration();

// 兼容直接从 Parallels 共享目录 (\\Mac\Home\...) 运行时 Chromium 沙箱拒绝 UNC 路径的问题
if (process.platform === 'win32' && process.execPath.startsWith('\\\\')) {
  app.commandLine.appendSwitch('no-sandbox');
}

let mainWindow = null;
let licenseService = null;
let storageService = null;
let tileService = null;

function writeStartupLog(msg) {
  try {
    const logDir = app.getPath('userData');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'startup.log'), `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch {
    // 忽略日志写入错误
  }
}

process.on('uncaughtException', (err) => {
  const detail = err && err.stack ? err.stack : String(err);
  writeStartupLog(`uncaughtException: ${detail}`);
  try {
    dialog.showErrorBox('边镇安居启动异常', `程序启动过程中发生错误：\n\n${err.message || err}`);
  } catch {
    // ignore
  }
});

process.on('unhandledRejection', (reason) => {
  writeStartupLog(`unhandledRejection: ${String(reason)}`);
});

function initServices() {
  const userDataDir = app.getPath('userData');
  const dataDir = path.join(userDataDir, 'data');
  const machineCode = getMachineCode();
  writeStartupLog(`initServices machineCode=${machineCode} dataDir=${dataDir}`);

  licenseService = new LicenseService({
    dataDir,
    publicKeyPem: PUBLIC_KEY_PEM,
    machineCode,
  });
  storageService = new StorageService(dataDir);
  storageService.ensureLockPassword();
  tileService = new TileService(dataDir);

  // 便捷部署：若本机尚未激活，但程序同级目录放有 license.lic，则自动尝试验签激活
  const currentStatus = licenseService.getStatus();
  if (!currentStatus.valid && currentStatus.code === 'NOT_ACTIVATED') {
    const exeDir = app.isPackaged ? path.dirname(app.getPath('exe')) : process.cwd();
    const adjacentLic = path.join(exeDir, 'license.lic');
    if (fs.existsSync(adjacentLic)) {
      try {
        const raw = fs.readFileSync(adjacentLic, 'utf8');
        licenseService.activate(raw);
      } catch {
        // 忽略无效的同级授权文件，由界面引导手动导入
      }
    }
  }
}

function createWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: '边镇安居 · 居民与房屋实景信息管理系统',
    backgroundColor: '#F8FAFC',
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.maximize();

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDesc) => {
    writeStartupLog(`did-fail-load: ${errorCode} ${errorDesc}`);
    dialog.showErrorBox('页面加载失败', `界面资源加载失败 (${errorCode})：${errorDesc}`);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeStartupLog(`render-process-gone: ${JSON.stringify(details)}`);
  });

  const indexHtml = path.join(__dirname, '..', 'renderer', 'index.html');
  writeStartupLog(`loadFile: ${indexHtml}`);
  mainWindow.loadFile(indexHtml);
}

function registerIpcHandlers() {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    machineCode: getMachineCode(),
    dataDir: path.join(app.getPath('userData'), 'data'),
    isPackaged: app.isPackaged,
  }));

  ipcMain.handle('license:status', () => licenseService.getStatus());

  ipcMain.handle('license:activate-text', (_event, rawText) => {
    return licenseService.activate(rawText);
  });

  ipcMain.handle('license:activate-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择边镇安居授权文件',
      properties: ['openFile'],
      filters: [
        { name: '授权文件 (*.lic)', extensions: ['lic', 'json', 'txt'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true };
    }
    try {
      const raw = fs.readFileSync(result.filePaths[0], 'utf8');
      return licenseService.activate(raw);
    } catch (err) {
      return {
        valid: false,
        code: 'READ_ERROR',
        message: `读取文件失败：${err.message}`,
        machineCode: getMachineCode(),
      };
    }
  });

  ipcMain.handle('storage:load', () => storageService.loadState());
  ipcMain.handle('storage:save', (_event, state) => storageService.saveState(state));

  ipcMain.handle('tiles:begin', (_event, { mapId }) => tileService.beginBuild(mapId));
  ipcMain.handle('tiles:write', (_event, { mapId, relPath, base64Data }) => tileService.writeTile(mapId, relPath, base64Data));
  ipcMain.handle('tiles:finish', (_event, { mapId, meta }) => tileService.finishBuild(mapId, meta));
  ipcMain.handle('tiles:get-active', () => tileService.getActiveMeta());
  ipcMain.handle('tiles:clear', () => tileService.clearTiles());

  ipcMain.handle('lock:verify', (_event, password) => ({
    ok: storageService.verifyLockPassword(password),
  }));

  ipcMain.handle('lock:update', (_event, newPassword) => {
    return storageService.updateLockPassword(newPassword);
  });

  const formatWriteError = (err) => {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
      return '目标文件可能正被其他程序（如 Excel）占用，请关闭后重试';
    }
    return `保存文件失败：${(err && err.message) || '未知错误'}`;
  };

  ipcMain.handle('backup:export', async (_event, { jsonContent, defaultFileName }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出本地数据备份',
      defaultPath: defaultFileName || '边镇安居_备份.json',
      filters: [{ name: 'JSON 备份文件 (*.json)', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    try {
      fs.writeFileSync(result.filePath, jsonContent, 'utf8');
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, message: formatWriteError(err) };
    }
  });

  ipcMain.handle('clipboard:write', (_event, text) => {
    clipboard.writeText(String(text || ''));
    return { ok: true };
  });

  ipcMain.handle('excel:download-template', async (_event, { townName } = {}) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '保存 Excel 导入模板',
      defaultPath: `边镇安居_${townName || '帕里镇'}_导入模板.xlsx`,
      filters: [{ name: 'Excel 工作簿 (*.xlsx)', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    try {
      const buf = buildTemplateBuffer(townName || '帕里镇');
      fs.writeFileSync(result.filePath, buf);
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, message: formatWriteError(err) };
    }
  });

  ipcMain.handle('excel:import', async (_event, { existingHouseholds } = {}) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择要导入的 Excel 文件',
      properties: ['openFile'],
      filters: [
        { name: 'Excel 文件 (*.xlsx, *.xls)', extensions: ['xlsx', 'xls'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true };
    }
    try {
      const parsed = parseExcelFile(result.filePaths[0], existingHouseholds || []);
      const merged = mergeHouseholdsIncremental(existingHouseholds || [], parsed.households);
      return {
        ok: true,
        ...parsed,
        households: merged.households,
        addedCount: merged.addedCount,
        updatedCount: merged.updatedCount,
      };
    } catch (err) {
      return { ok: false, message: err.message || 'Excel 解析失败' };
    }
  });

  ipcMain.handle('excel:export', async (_event, { households, townName } = {}) => {
    const stamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出全部房屋与居民信息 (Excel)',
      defaultPath: `边镇安居_${townName || '帕里镇'}_全部数据_${stamp}.xlsx`,
      filters: [{ name: 'Excel 工作簿 (*.xlsx)', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    try {
      const buf = buildExportBuffer(households || [], townName || '帕里镇');
      fs.writeFileSync(result.filePath, buf);
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, message: formatWriteError(err) };
    }
  });

  ipcMain.handle('excel:export-residents', async (_event, { rows, townName } = {}) => {
    const stamp = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出居民花名册 (Excel)',
      defaultPath: `边镇安居_${townName || '帕里镇'}_居民花名册_${stamp}.xlsx`,
      filters: [{ name: 'Excel 工作簿 (*.xlsx)', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    try {
      const buf = buildResidentsExportBuffer(rows || [], townName || '帕里镇');
      fs.writeFileSync(result.filePath, buf);
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, message: formatWriteError(err) };
    }
  });
}

// 单实例锁，避免多开导致数据写冲突
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    try {
      writeStartupLog(`app ready, execPath=${process.execPath}`);
      initServices();
      registerIpcHandlers();
      createWindow();
    } catch (err) {
      writeStartupLog(`whenReady error: ${err && err.stack ? err.stack : err}`);
      dialog.showErrorBox('边镇安居启动失败', String(err && err.message ? err.message : err));
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
