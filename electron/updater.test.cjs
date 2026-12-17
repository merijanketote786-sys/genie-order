const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setupUpdater } = require('./updater.cjs');
function fixture(responses = [], overrides = {}) {
  const updater = new EventEmitter();
  let downloads = 0, installs = 0, checks = 0;
  const messages = [];
  updater.checkForUpdates = async () => { checks++; };
  updater.downloadUpdate = async () => { downloads++; };
  updater.quitAndInstall = () => { installs++; };
  const controller = setupUpdater({ app: { isPackaged: true }, updater, getWindow: () => undefined,
    dialog: { showMessageBox: async (message) => { messages.push(message); return { response: responses.shift() ?? 1 }; } }, enabled: true, platform: 'win32', ...overrides });
  const emit = async (event, data) => { for (const fn of updater.listeners(event)) await fn(data); };
  return { updater, controller, emit, messages, counts: () => ({ downloads, installs, checks }) };
}
test('startup checks but never downloads or installs automatically', async () => {
  const f = fixture(); await f.controller.check();
  assert.deepEqual(f.counts(), { checks: 1, downloads: 0, installs: 0 });
  assert.equal(f.updater.autoDownload, false); assert.equal(f.updater.autoInstallOnAppQuit, false);
});
test('Later leaves the installed version untouched', async () => {
  const f = fixture([1]); await f.emit('update-available', { version: '1.0.1' });
  assert.equal(f.counts().downloads, 0); assert.equal(f.counts().installs, 0);
  assert.equal(f.messages[0].defaultId, 1); assert.equal(f.messages[0].cancelId, 1);
});
test('Update Now downloads, restart still needs separate consent', async () => {
  const f = fixture([0, 1]); await f.emit('update-available', { version: '1.0.1' }); await f.emit('update-downloaded');
  assert.equal(f.counts().downloads, 1); assert.equal(f.counts().installs, 0);
});
test('Restart and Install installs only after explicit consent', async () => {
  const f = fixture([0]); await f.emit('update-downloaded'); assert.equal(f.counts().installs, 1);
  assert.match(f.messages[0].detail, /Save or clear every open bill/);
});
test('missing private delivery never attempts a public download', async () => {
  const f = fixture([], { enabled: false }); await f.controller.check(); await f.controller.check(true);
  assert.equal(f.counts().checks, 0); assert.equal(f.counts().downloads, 0);
  assert.match(f.messages[0].message, /Private desktop updates are not connected/);
});
test('development and non-Windows runs do not check installers', async () => {
  for (const overrides of [{ app: { isPackaged: false } }, { platform: 'linux' }]) {
    const f = fixture([], overrides); await f.controller.check(); assert.equal(f.counts().checks, 0);
  }
});
test('failed manual check is recoverable without download or restart', async () => {
  const f = fixture(); f.updater.checkForUpdates = async () => { throw new Error('private details'); };
  await f.controller.check(true);
  assert.match(f.messages[0].message, /could not be completed/);
  assert.doesNotMatch(JSON.stringify(f.messages), /private details/);
  assert.equal(f.counts().downloads, 0); assert.equal(f.counts().installs, 0);
});
test('simultaneous checks do not send duplicate requests', async () => {
  const f = fixture(); let finish; let requests = 0;
  f.updater.checkForUpdates = () => { requests++; return new Promise((resolve) => { finish = resolve; }); };
  const first = f.controller.check(); await f.controller.check(); finish(); await first; assert.equal(requests, 1);
});
test('private installer configuration contains no public feed or legacy app bundle', () => {
  const config = require('./builder.config.cjs');
  assert.equal(config.publish, null);
  assert.equal(config.nsis.deleteAppDataOnUninstall, false);
  assert.deepEqual(config.win.target, [{ target: 'nsis', arch: ['x64'] }]);
  assert(!config.files.some(file => file.includes('dist-offline') || file.includes('src/')));
});
test('desktop opens published POS and rejects untrusted printer requests', async () => {
  const vm = require('node:vm'); const fs = require('node:fs');
  const handlers = new Map(); const windows = []; let ready;
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = (fn) => { this.openHandler = fn; };
      this.webContents.mainFrame = { url: 'https://www.hbpos.click/pos' };
      windows.push(this);
    }
    loadURL(url) { this.url = url; return Promise.resolve(); }
  }
  const app = new EventEmitter(); app.isPackaged = true;
  app.requestSingleInstanceLock = () => true;
  app.whenReady = () => ({ then(fn) { ready = fn; } });
  const updater = new EventEmitter();
  const electron = { app, BrowserWindow: Window, Menu: { setApplicationMenu() {}, buildFromTemplate(x) { return x; } }, shell: { openExternal() {} }, ipcMain: { handle(name, fn) { handlers.set(name, fn); } }, dialog: { showMessageBox: async () => ({ response: 1 }) } };
  vm.runInNewContext(fs.readFileSync(require.resolve('./main.cjs'), 'utf8'), {
    __dirname: __dirname, process, URL,
    require(name) { if (name === 'electron') return electron; if (name === 'electron-updater') return { autoUpdater: updater }; return require(name); },
  });
  ready();
  assert.equal(windows[0].url, 'https://www.hbpos.click');
  assert.equal(windows[0].options.webPreferences.nodeIntegration, false);
  assert.equal(windows[0].options.webPreferences.contextIsolation, true);
  assert.equal(windows[0].options.webPreferences.sandbox, true);
  const result = await handlers.get('hb:print')({ sender: {}, senderFrame: {} }, { html: 'test' });
  assert.equal(result.ok, false); assert.equal(result.error, 'Not allowed');
  let denied = false;
  try { await handlers.get('hb:get-printers')({ sender: {}, senderFrame: {} }); } catch { denied = true; }
  assert.equal(denied, true);
});
