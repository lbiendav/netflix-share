'use strict';

const { app, BrowserWindow, ipcMain, desktopCapturer, session, shell } = require('electron');
const path = require('path');
const { createServer } = require('../server/signal');

const autoArg = process.argv.find((a) => a.startsWith('--auto='));
const autoMatch = autoArg ? autoArg.slice('--auto='.length) : null;
const listWindows = process.argv.includes('--list-windows');
const PORT = Number(process.env.PORT || 8090);

let mainWindow = null;
let relay = null;
let token = null;
let pendingSourceId = null;

const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

const LOG_FILE = path.join(os.tmpdir(), 'watchparty-host.log');

const log = (line) => {
  const text = `[watchparty] ${line}\n`;
  process.stdout.write(text);
  try { fs.appendFileSync(LOG_FILE, text); } catch {}
};

function matchingSource(sources, pattern) {
  if (!pattern) return null;
  const re = new RegExp(pattern, 'i');
  return sources.find((s) => re.test(s.name)) || null;
}

async function listSources(withThumbs) {
  return desktopCapturer.getSources({
    types: ['window', 'screen'],
    thumbnailSize: withThumbs ? { width: 320, height: 180 } : { width: 0, height: 0 },
    fetchWindowIcons: false,
  });
}

// Chrome đẩy video DRM sang overlay phần cứng khi bật tăng tốc, và WGC không chụp được overlay đó.
function detectChromeRendering() {
  const script = "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.CommandLine }";
  execFile('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 10000, windowsHide: true }, (err, stdout) => {
    if (err || !stdout) return;
    const hardware = !/--disable-gpu(\s|$)/.test(stdout);
    log(`chrome hardware acceleration: ${hardware ? 'on' : 'off'}`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('chrome-rendering', { hardware });
    }
  });
}

app.whenReady().then(async () => {
  if (listWindows) {
    const sources = await listSources(false);
    for (const source of sources) log(`window ${source.id} :: ${source.name}`);
    app.quit();
    return;
  }
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      const sources = await listSources(false);
      const chosen =
        sources.find((s) => s.id === pendingSourceId) ||
        matchingSource(sources, autoMatch) ||
        sources.find((s) => s.id.startsWith('screen'));
      if (!chosen) {
        callback({});
        return;
      }
      callback({ video: chosen, audio: 'loopback' });
    },
    { useSystemPicker: false },
  );

  relay = createServer({ port: PORT });
  try {
    await relay.listen();
  } catch (err) {
    log(`cannot listen on ${PORT}: ${err.message}`);
    app.quit();
    return;
  }
  token = relay.createRoom();
  const watchUrl = relay.watchUrl(token);
  log(`relay: http://127.0.0.1:${relay.port}`);
  log(`guest: ${watchUrl}`);
  log(`token: ${token}`);

  mainWindow = new BrowserWindow({
    show: false,
    width: 820,
    height: 620,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: '#0b0b0f',
    title: 'watchparty',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.removeMenu();
  mainWindow.once('ready-to-show', () => mainWindow.show());

  detectChromeRendering();
  mainWindow.webContents.on('console-message', (_event, _level, message) => log(`renderer: ${message}`));
  mainWindow.webContents.on('preload-error', (_event, _path, error) => log(`preload error: ${error.message}`));
  mainWindow.webContents.on('render-process-gone', (_event, details) => log(`renderer gone: ${details.reason}`));
  let autoRan = false;
  const runAuto = async () => {
    if (autoRan || !autoMatch) return;
    autoRan = true;
    const sources = await listSources(false);
    const src = matchingSource(sources, autoMatch);
    if (!src) {
      log(`auto: no window matched /${autoMatch}/i`);
      return;
    }
    pendingSourceId = src.id;
    log(`auto: capturing "${src.name}"`);
    mainWindow.webContents.send('auto-start');
  };
  mainWindow.webContents.on('did-start-loading', () => log('page: did-start-loading'));
  mainWindow.webContents.on('did-stop-loading', () => log('page: did-stop-loading'));
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => log(`page: fail ${code} ${desc} ${url}`));
  mainWindow.webContents.on('dom-ready', () => log('page: dom-ready'));
  mainWindow.webContents.once('did-finish-load', runAuto);
  log('page: loading');
  mainWindow.loadFile(path.join(__dirname, 'index.html'), {
    query: { room: token, port: String(relay.port), url: watchUrl },
  }).then(() => { log('page: loadFile resolved'); runAuto(); }).catch((err) => log(`loadFile failed: ${err.message}`));
});

process.on('unhandledRejection', (err) => log(`unhandled: ${err && err.message ? err.message : err}`));

ipcMain.handle('sources:list', async () => {
  const sources = await listSources(true);
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    kind: s.id.startsWith('screen') ? 'screen' : 'window',
    thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null,
  }));
});

ipcMain.handle('capture:select', async (_event, id) => {
  const sources = await listSources(false);
  const src = sources.find((s) => s.id === id);
  if (!src) return false;
  pendingSourceId = src.id;
  log(`selected: ${src.name}`);
  return true;
});

ipcMain.on('capture:started', () => log('capture running'));

ipcMain.on('open-external', (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//.test(url)) shell.openExternal(url);
});

ipcMain.on('log', (_event, message) => log(String(message)));

app.on('window-all-closed', async () => {
  if (relay) await relay.close();
  app.quit();
});
