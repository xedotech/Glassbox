'use strict';
// Opens Glassbox in its own app window using the Edge (or Chrome) that is already on the
// computer, in "app mode": no tabs or address bar, a separate profile, its own taskbar entry.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { IS_WIN, IS_MAC, findExe, openExternal } = require('./util');

function candidates() {
  if (IS_WIN) {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const la = process.env.LOCALAPPDATA || '';
    return [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(la, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(la, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ];
  }
  if (IS_MAC) {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  return ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'brave-browser'].map((n) => findExe(n)).filter(Boolean);
}

function findAppBrowser() {
  for (const c of candidates()) { try { if (fs.statSync(c).isFile()) return c; } catch { /* next */ } }
  return null;
}

function openWindow(url, dataDir) {
  const exe = findAppBrowser();
  if (!exe) { openExternal(url); return { kind: 'browser', child: null }; }
  const profile = path.join(dataDir, 'window-profile');
  fs.mkdirSync(profile, { recursive: true });
  const args = [
    `--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--window-size=1460,940', '--disable-sync', '--disable-extensions',
    '--disable-features=Translate,msEdgeSidebarV2,msUndersideButton,msHubApps,msEdgeShoppingUI',
  ];
  const child = cp.spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
  child.on('error', () => openExternal(url));
  child.unref();
  return { kind: 'app', child, exe };
}

module.exports = { openWindow, findAppBrowser };
