const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const { moodleWebRequest, clearMoodleWebSession } = require('./moodleWebSession.cjs');
const { buildExternalCorsResponse } = require('./corsHeaders.cjs');
const fs = require('fs');
const path = require('path');

function resolveAppIcon() {
  const candidates = [
    path.join(__dirname, '../dist/icon-512.png'),
    path.join(__dirname, '../public/icon-512.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

/**
 * Permite peticiones directas (incluyendo streaming SSE) desde Electron
 * hacia cualquier servidor Moodle o LLM (cloud o LAN HTTP) sin bloqueos CORS.
 */
function setupExternalCors(targetSession) {
  const filter = { urls: ['http://*/*', 'https://*/*'] };

  targetSession.webRequest.onBeforeSendHeaders(filter, (details, callback) => {
    const requestHeaders = { ...details.requestHeaders };
    const isDevServer =
      typeof process.env.VITE_DEV_SERVER_URL === 'string' &&
      details.url.startsWith(process.env.VITE_DEV_SERVER_URL);

    if (!isDevServer) {
      for (const key of Object.keys(requestHeaders)) {
        if (key.toLowerCase() === 'origin') {
          const val = String(requestHeaders[key] || '');
          if (val === 'null' || val.startsWith('file://')) {
            delete requestHeaders[key];
          }
        }
      }
    }

    callback({ requestHeaders });
  });

  targetSession.webRequest.onHeadersReceived(filter, (details, callback) => {
    callback(buildExternalCorsResponse(details, process.env.VITE_DEV_SERVER_URL));
  });
}

function createWindow() {
  const iconPath = resolveAppIcon();
  const win = new BrowserWindow({
    width: 980,
    height: 780,
    minWidth: 420,
    minHeight: 620,
    title: 'EvaPocket',
    ...(iconPath ? { icon: iconPath } : {}),
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Abrir enlaces externos en el navegador web por defecto del sistema
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

function setupMoodleWebIpc() {
  ipcMain.handle('moodle-web:request', (_event, params) => moodleWebRequest(params));
  ipcMain.handle('moodle-web:clear', (_event, sessionKey) => {
    clearMoodleWebSession(sessionKey);
  });
}

app.whenReady().then(() => {
  setupMoodleWebIpc();
  setupExternalCors(session.defaultSession);
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
