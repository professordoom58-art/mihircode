/**
 * Electron main process (CommonJS).
 *
 * Responsibilities:
 *  - spawn the local Node daemon (tsx, no build step) unless one is already up
 *  - create the frameless window and wire the custom Windows titlebar
 *  - expose a tiny, explicit IPC surface through preload.cjs
 */

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const net = require('node:net');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

app.setName('mihircode');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.HFCODE_PORT || 8787);
const IS_DEV = process.env.HFCODE_DEV === '1';
const SERVER_ENTRY = path.join(ROOT, 'dist-server', 'index.cjs');

let mainWindow = null;
let daemon = null;
let quitting = false;

// ---------------------------------------------------------------------------
// Daemon lifecycle
// ---------------------------------------------------------------------------

function isPortOpen(port, timeoutMs = 700) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (value) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function waitForPort(port, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await isPortOpen(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

async function startDaemon() {
  if (await isPortOpen(PORT)) {
    console.log(`[app] daemon already listening on ${PORT}`);
    return;
  }

  const packaged = app.isPackaged;
  const command = packaged ? process.execPath : process.env.HFCODE_NODE || 'node';
  const args = packaged ? [SERVER_ENTRY] : ['--import', 'tsx', 'src/server/index.ts'];
  const dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  daemon = spawn(command, args, {
    cwd: ROOT,
    env: {
      ...process.env,
      HFCODE_PORT: String(PORT),
      PORT: String(PORT),
      HFCODE_DATA_DIR: packaged ? dataDir : process.env.HFCODE_DATA_DIR || path.join(ROOT, 'data'),
      HFCODE_ROOT_DIR: process.env.HFCODE_ROOT_DIR || app.getPath('documents'),
      ...(packaged
        ? {
            HFCODE_PACKAGED: '1',
            ELECTRON_RUN_AS_NODE: '1',
            TELEGRAM_BOT_TOKEN: '',
            ALLOWED_USER_ID: '',
          }
        : {}),
    },
    stdio: 'inherit',
    windowsHide: true,
  });

  daemon.on('exit', (code) => {
    console.log(`[app] daemon exited with code ${code}`);
    daemon = null;
    if (!quitting && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('daemon:state', { running: false });
    }
  });

  const ready = await waitForPort(PORT);
  console.log(`[app] daemon ready: ${ready}`);
  return ready;
}

function stopDaemon() {
  if (!daemon || daemon.killed) return;
  const pid = daemon.pid;
  try {
    if (process.platform === 'win32' && pid) {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      daemon.kill('SIGTERM');
    }
  } catch (error) {
    console.error('[app] failed to stop daemon', error);
  }
  daemon = null;
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    frame: false,
    thickFrame: true,
    backgroundColor: '#181818',
    title: 'mihircode',
    icon: path.join(ROOT, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  const sendState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('window:state', {
      maximized: mainWindow.isMaximized(),
      fullScreen: mainWindow.isFullScreen(),
    });
  };
  mainWindow.on('maximize', sendState);
  mainWindow.on('unmaximize', sendState);
  mainWindow.on('enter-full-screen', sendState);
  mainWindow.on('leave-full-screen', sendState);

  if (IS_DEV) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    // Load the built renderer from the daemon (http://127.0.0.1:<port>) instead
    // of file://. A file page has an opaque origin (`Origin: null`), which the
    // daemon no longer trusts; serving over loopback http keeps a real origin
    // and matches the CSP/A connect-src already declared for the renderer.
    const retryLoad = (attempt = 0) => {
      mainWindow.loadURL(`http://127.0.0.1:${PORT}/`).catch(() => {
        if (attempt < 20) setTimeout(() => retryLoad(attempt + 1), 500);
      });
    };
    retryLoad();
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

ipcMain.on('window:minimize', () => mainWindow?.minimize());

ipcMain.on('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});

ipcMain.on('window:close', () => mainWindow?.close());

ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

ipcMain.handle('dialog:pickFolder', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a workspace folder',
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: app.getPath('documents'),
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle('dialog:pickFiles', async () => {
  if (!mainWindow) return [];
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Attach files',
    properties: ['openFile', 'multiSelections'],
    defaultPath: app.getPath('documents'),
    filters: [
      { name: 'All files', extensions: ['*'] },
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] },
      { name: 'Documents', extensions: ['md', 'txt', 'pdf', 'json', 'csv', 'log'] },
      { name: 'Code', extensions: ['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'css', 'html'] },
    ],
  });
  if (result.canceled) return [];
  return result.filePaths;
});

ipcMain.handle('shell:openPath', async (_event, target) => {
  if (typeof target !== 'string' || !target) return { ok: false, error: 'invalid path' };
  try {
    if (!fs.existsSync(target)) return { ok: false, error: 'path does not exist' };
    if (!fs.statSync(target).isDirectory()) {
      return { ok: false, error: 'only directories can be opened' };
    }
    const error = await shell.openPath(target);
    return error ? { ok: false, error } : { ok: true };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
});

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  platform: process.platform,
  port: PORT,
  dev: IS_DEV,
}));

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.mihircode.app');
    await startDaemon();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  quitting = true;
  stopDaemon();
});

process.on('exit', stopDaemon);
