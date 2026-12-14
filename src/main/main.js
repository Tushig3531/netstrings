'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { app, BrowserWindow, ipcMain, shell, nativeTheme, Menu } = require('electron');
const { Engine } = require('./engine');

const DEMO = process.argv.includes('--demo') || process.env.NETSTRINGS_DEMO === '1' || process.platform !== 'darwin';
let win = null, engine = null;

/** The root helper must be a real file on disk, outside the app archive. */
function helperScript() {
  return path.join(__dirname, 'helper.sh').replace('app.asar', 'app.asar.unpacked');
}

/**
 * The real macOS icon of the app that owns a process, as a data URL.
 * Reads the app's .icns file and converts it with the built in `sips` tool.
 * (Electron's app.getFileIcon crashes on macOS 26, so it is not used.)
 */
const iconCache = new Map();
const run = (cmd, args) => new Promise((r) => execFile(cmd, args, { timeout: 5000 }, (e, o) => r(e ? '' : String(o || '').trim())));

async function iconFor(bundle, system) {
  if (process.platform !== 'darwin' || process.env.NETSTRINGS_NO_ICONS) return null;
  if (bundle && !system) { const url = await bundleIcon(bundle); if (url) return url; }
  return systemIcon();
}

function systemIcon() {
  return firstIcon([
    '/System/Applications/System Settings.app/Contents/Resources/AppIcon.icns',
    '/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/ToolbarAdvanced.icns',
    '/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns',
  ]);
}

async function bundleIcon(bundle) {
  const plist = path.join(bundle, 'Contents', 'Info.plist');
  let name = await run('/usr/bin/plutil', ['-extract', 'CFBundleIconFile', 'raw', '-o', '-', plist]);
  if (!name) name = 'AppIcon';
  if (!/\.icns$/.test(name)) name += '.icns';
  return firstIcon([path.join(bundle, 'Contents', 'Resources', name), path.join(bundle, 'Contents', 'Resources', 'AppIcon.icns')]);
}

async function firstIcon(files) {
  for (const f of files) {
    if (iconCache.has(f)) { const v = await iconCache.get(f); if (v) return v; continue; }
    const job = (async () => {
      if (!fs.existsSync(f)) return null;
      const out = path.join(os.tmpdir(), `netstrings-icon-${process.pid}-${iconCache.size}.png`);
      await run('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '64', f, '--out', out]);
      try { const png = fs.readFileSync(out); fs.unlinkSync(out); return `data:image/png;base64,${png.toString('base64')}`; } catch { return null; }
    })();
    iconCache.set(f, job);
    const v = await job; if (v) return v;
  }
  return null;
}

function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1020, minHeight: 660,
    backgroundColor: '#05070b', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 19 },
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // poll slowly while nobody can see the window
  const active = () => engine && engine.setActive(win.isVisible() && !win.isMinimized());
  for (const ev of ['hide', 'show', 'minimize', 'restore']) win.on(ev, active);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('did-finish-load', async () => {
    send('ns:icons', engine.allIcons());
  });
  if (process.env.NETSTRINGS_SMOKE) {
    // automated check: print renderer messages, save a screenshot, quit
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.level || '', e.message));
    win.webContents.on('preload-error', (_e, p, err) => console.log('[preload-error]', p, err));
    setTimeout(async () => {
      const img = await win.webContents.capturePage();
      require('fs').writeFileSync(process.env.NETSTRINGS_SMOKE, img.toPNG());
      const ok = await win.webContents.executeJavaScript('!!document.querySelector("#labels canvas") && document.querySelector("#veil").classList.contains("gone") && document.querySelectorAll("#view .item").length > 0');
      console.log('[smoke] ui ready:', ok);
      app.quit();
    }, 14000);
  }
}

/** A real Mac menu bar: About, Hide and Quit, copy and paste for the question box, View and Help. */
function buildMenu() {
  const tell = (what) => () => send('ns:menu', what);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: [
      { label: 'All Apps', accelerator: 'CmdOrCtrl+L', click: tell('panel') },
      { type: 'separator' },
      { label: 'Color by App', accelerator: 'CmdOrCtrl+1', click: tell('color:app') },
      { label: 'Color by Privacy', accelerator: 'CmdOrCtrl+2', click: tell('color:privacy') },
      { type: 'separator' },
      { role: 'togglefullscreen' },
      ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]),
    ] },
    { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'NetStrings Help', accelerator: 'CmdOrCtrl+?', click: tell('help') }] },
  ]));
}

function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

app.whenReady().then(() => {
  engine = new Engine({ dataDir: app.getPath('userData'), helperScript: helperScript(), demo: DEMO, iconFor });
  engine.on('update', (u) => send('ns:update', u));
  engine.on('status', (s) => send('ns:status', s));
  engine.on('icons', (i) => send('ns:icons', i));

  const h = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));
  h('ns:setMode', (m) => engine.setMode(m === 'advanced' ? 'advanced' : 'regular'));
  h('ns:restore', (ip) => engine.restore(ip || null));
  h('ns:locate', (ip) => engine.locate(String(ip)));
  h('ns:quit', (r) => engine.quit(r || {}));
  h('ns:closeTabs', (r) => engine.closeTabs(r || {}));
  h('ns:openExtensions', (r) => engine.openExtensions(r || {}));

  buildMenu();
  createWindow();
  engine.start();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

let quitting = false;
app.on('before-quit', (e) => {
  // turn Advanced mode off cleanly before leaving
  if (quitting || !engine) return;
  e.preventDefault(); quitting = true;
  Promise.race([engine.stop(), new Promise((r) => setTimeout(r, 3000))]).then(() => app.quit());
});
app.on('window-all-closed', () => app.quit());
