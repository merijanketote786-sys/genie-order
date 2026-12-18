// HB POS desktop loads the published app: all secrets and server functions stay in Lovable Cloud.
const { app, BrowserWindow, Menu, shell, ipcMain, dialog, screen } = require('electron');
const path = require('node:path');
const { autoUpdater } = require('electron-updater');
const { setupUpdater } = require('./updater.cjs');
const SITE = 'https://www.hbpos.click';
const ORIGIN = new URL(SITE).origin;
let mainWindow;
let updates;

function sameSite(url) {
  try { return new URL(url).origin === ORIGIN; } catch { return false; }
}
function external(url) {
  try {
    if (['https:', 'http:', 'mailto:', 'tel:', 'whatsapp:'].includes(new URL(url).protocol)) void shell.openExternal(url);
  } catch { /* Malformed URLs are not opened. */ }
}
function trustedSender(event) {
  return event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame && sameSite(event.senderFrame.url);
}
function createWindow() {
  // Never open larger than the screen: on small or scaled laptop displays the bottom of the POS would sit off-screen.
  const area = screen?.getPrimaryDisplay?.().workAreaSize ?? { width: 1280, height: 860 };
  const win = new BrowserWindow({
    width: Math.min(1280, area.width), height: Math.min(860, area.height),
    minWidth: Math.min(960, area.width), minHeight: Math.min(640, area.height),
    backgroundColor: '#243B53', title: 'HB POS', icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.cjs') },
  });
  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = undefined; });
  win.webContents.on('will-navigate', (event, url) => {
    if (!sameSite(url)) { event.preventDefault(); external(url); }
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!sameSite(url)) { event.preventDefault(); external(url); }
  });
  win.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) void dialog.showMessageBox(win, {
      type: 'warning', title: 'HB POS', message: 'HB POS could not open.',
      detail: 'Check your internet connection, then choose File → Refresh POS. This desktop app uses your existing online account and data.', buttons: ['OK'],
    });
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'reload', label: 'Refresh POS' }, { label: 'Check for Updates', click: () => void updates.check(true) }, { type: 'separator' }, { role: 'quit', label: 'Close' }] },
    { label: 'Print', submenu: [{ role: 'print', label: 'Print…', accelerator: 'CmdOrCtrl+P' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
  ]));
  // Startup checking is intentionally disabled pending authenticated private delivery.
  win.once('ready-to-show', () => void updates.check(false));
  void win.loadURL(SITE).catch(() => {});
}
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || sameSite(url) || url.startsWith(`blob:${ORIGIN}/`)) {
      return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } } };
    }
    external(url);
    return { action: 'deny' };
  });
});

ipcMain.handle('hb:get-printers', async (event) => {
  if (!trustedSender(event)) throw new Error('Not allowed');
  const list = await event.sender.getPrintersAsync();
  return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, description: p.description || '', isDefault: !!p.isDefault, status: p.status || 0 }));
});
ipcMain.handle('hb:print', async (event, o) => {
  if (!trustedSender(event)) return { ok: false, error: 'Not allowed' };
  if (!o || typeof o.html !== 'string' || o.html.length > 5_000_000) return { ok: false, error: 'Invalid print job' };
  const width = Number(o.widthMm ?? 80), height = Number(o.heightMm ?? 297);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 1000 || height > 10000) return { ok: false, error: 'Invalid paper size' };
  if (o.deviceName && typeof o.deviceName !== 'string') return { ok: false, error: 'Invalid printer' };
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, nodeIntegration: false, contextIsolation: true } });
  try {
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(o.html));
    return await new Promise((resolve) => {
      w.webContents.print({ silent: !!o.silent && !!o.deviceName, deviceName: o.deviceName || undefined, copies: Math.min(10, Math.max(1, Number(o.copies) || 1)), printBackground: true, margins: { marginType: 'none' }, pageSize: { width: Math.round(width * 1000), height: Math.round(height * 1000) } },
        (ok, reason) => resolve(ok ? { ok: true } : { ok: false, error: reason || 'Print cancel/failed' }));
    });
  } catch { return { ok: false, error: 'Print failed. Check the selected printer.' }; }
  finally { if (!w.isDestroyed()) w.destroy(); }
});
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (mainWindow?.isMinimized()) mainWindow.restore(); mainWindow?.focus(); });
  app.whenReady().then(() => {
    updates = setupUpdater({ app, updater: autoUpdater, dialog, getWindow: () => mainWindow, enabled: false });
    createWindow();
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}
