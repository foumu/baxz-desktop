const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('baxzApi', {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getLicenseStatus: () => ipcRenderer.invoke('license:status'),
  activateLicenseWithText: (rawText) => ipcRenderer.invoke('license:activate-text', rawText),
  activateLicenseWithFile: () => ipcRenderer.invoke('license:activate-file'),
  loadAppState: () => ipcRenderer.invoke('storage:load'),
  saveAppState: (state) => ipcRenderer.invoke('storage:save', state),
  beginTileBuild: (mapId) => ipcRenderer.invoke('tiles:begin', { mapId }),
  writeTile: (mapId, relPath, base64Data) => ipcRenderer.invoke('tiles:write', { mapId, relPath, base64Data }),
  finishTileBuild: (mapId, meta) => ipcRenderer.invoke('tiles:finish', { mapId, meta }),
  getActiveTileMeta: () => ipcRenderer.invoke('tiles:get-active'),
  clearMapTiles: () => ipcRenderer.invoke('tiles:clear'),
  verifyLockPassword: (password) => ipcRenderer.invoke('lock:verify', password),
  updateLockPassword: (newPassword) => ipcRenderer.invoke('lock:update', newPassword),
  exportBackup: (jsonContent, defaultFileName) => ipcRenderer.invoke('backup:export', { jsonContent, defaultFileName }),
  downloadExcelTemplate: (townName) => ipcRenderer.invoke('excel:download-template', { townName }),
  importExcelFile: (existingHouseholds) => ipcRenderer.invoke('excel:import', { existingHouseholds }),
  exportExcelData: (households, townName) => ipcRenderer.invoke('excel:export', { households, townName }),
  exportResidentsExcel: (rows, townName) => ipcRenderer.invoke('excel:export-residents', { rows, townName }),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
});
