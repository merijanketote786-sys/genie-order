// Main-process only. No repository token belongs in an installer.
function setupUpdater({ app, updater, dialog, getWindow, enabled = false, platform = process.platform }) {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  let checking = false;
  let busy = false;
  let manual = false;
  let errorShown = false;
  const show = (options) => {
    const win = getWindow();
    return win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
  };
  const error = async () => {
    if (errorShown) return;
    errorShown = true;
    await show({ type: 'warning', title: 'HB POS update', message: 'The update could not be completed.', detail: 'Your current version remains installed. Check your connection and try again later.', buttons: ['OK'] });
  };
  updater.on('error', () => { if (manual || busy) void error(); });
  updater.on('update-available', async (info) => {
    if (busy) return;
    busy = true;
    try {
      const choice = await show({ type: 'info', title: 'HB POS update', message: `New update available — ${info.version}`, detail: 'Download the update now? You can keep working until it is ready. Save all open bills before restarting.', buttons: ['Update Now', 'Later'], defaultId: 1, cancelId: 1 });
      if (choice.response !== 0) return;
      await updater.downloadUpdate();
    } catch { await error(); }
    finally { busy = false; }
  });
  updater.on('update-downloaded', async () => {
    const choice = await show({ type: 'info', title: 'HB POS update', message: 'Update ready to install', detail: 'Save or clear every open bill first. Restarting closes this window. Choose Later to keep working.', buttons: ['Restart and Install', 'Later'], defaultId: 1, cancelId: 1 });
    if (choice.response === 0) updater.quitAndInstall(false, true);
  });
  updater.on('update-not-available', () => {
    if (manual) void show({ type: 'info', title: 'HB POS update', message: 'You have the latest desktop version.', buttons: ['OK'] });
  });
  return {
    async check(isManual = false) {
      if (checking || busy) return;
      if (!app.isPackaged || platform !== 'win32' || !enabled) {
        if (isManual) await show({ type: 'info', title: 'HB POS update', message: 'Private desktop updates are not connected yet.', detail: 'Website changes arrive when HB POS is published. Installer updates need a private authenticated download service. No files are published publicly.', buttons: ['OK'] });
        return;
      }
      checking = true; manual = isManual; errorShown = false;
      try { await updater.checkForUpdates(); }
      catch { if (isManual) await error(); }
      finally { checking = false; manual = false; }
    },
  };
}
module.exports = { setupUpdater };
