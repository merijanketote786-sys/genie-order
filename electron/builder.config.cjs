// GitHub Actions builds installers on Windows, not in Lovable's web runtime.
const fs = require('node:fs');
const path = require('node:path');
const configFile = path.join(__dirname, 'release-config.json');
const release = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
module.exports = {
  appId: 'click.hbpos.desktop',
  productName: 'HB POS',
  artifactName: 'HBPOS-Setup-${version}-${arch}.${ext}',
  directories: { output: '../electron-release', buildResources: '.' },
  files: ['main.cjs', 'preload.cjs', 'updater.cjs', 'package.json', 'release-config.json'],
  // Deliberately disabled until private authenticated delivery is implemented.
  publish: null,
  win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'icon.ico' },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, createDesktopShortcut: true, createStartMenuShortcut: true, shortcutName: 'HB POS', deleteAppDataOnUninstall: false },
  extraMetadata: { version: release.version || require('./package.json').version },
};
