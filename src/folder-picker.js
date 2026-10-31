'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

function listFolders(input) {
  const directory = path.resolve(input || os.homedir());
  try {
    if (!fs.statSync(directory).isDirectory()) throw new Error('not a folder');
    const dirs = fs.readdirSync(directory, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => ({ name: d.name, path: path.join(directory, d.name) })).sort((a, b) => a.name.localeCompare(b.name));
    const parent = path.dirname(directory);
    return { path: directory, parent: parent === directory ? null : parent, children: dirs.slice(0, 500), truncated: dirs.length > 500 };
  } catch { throw Object.assign(new Error('That folder could not be opened. Check the path and access, then try again.'), { userFacing: true }); }
}

// A shown, transparent owner gives the modal folder dialog a foreground window.
// Merely constructing a Form leaves an invisible owner and can put the picker
// behind the application. No project path is interpolated into this script.
const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.ShowInTaskbar = $false
$owner.TopMost = $true
$owner.Opacity = 0
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Choose the project folder for Glassbox'
$dialog.ShowNewFolderButton = $true
try {
  $owner.Show()
  $owner.Activate()
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Out.Write($dialog.SelectedPath)
  }
} finally {
  $dialog.Dispose()
  $owner.Close()
  $owner.Dispose()
}
`;

async function pickFolder({ platform = process.platform, runTool, findExe }) {
  let exe, args;
  if (platform === 'win32') { exe = 'powershell.exe'; args = ['-NoProfile', '-NonInteractive', '-STA', '-Command', WINDOWS_SCRIPT]; }
  else if (platform === 'darwin') { exe = 'osascript'; args = ['-e', 'POSIX path of (choose folder with prompt "Choose the project folder for the agent")']; }
  else { exe = findExe('zenity'); if (!exe) return { path: null, unsupported: true }; args = ['--file-selection', '--directory']; }
  const result = await runTool(exe, args, { timeout: 10 * 60 * 1000 });
  // Zenity returns 1 for a normal Cancel; WinForms/AppleScript differ.
  if (result.code !== 0 && !(platform !== 'win32' && result.code === 1 && !result.stdout)) {
    const message = result.code === -2 ? 'The folder picker timed out. Try again or enter a folder path.' : 'Could not open the folder picker. Try again or enter a folder path.';
    throw Object.assign(new Error(message), { userFacing: true });
  }
  return { path: result.stdout.trim().replace(platform === 'darwin' ? /\/$/ : /$^/, '') || null };
}

module.exports = { pickFolder, listFolders, WINDOWS_SCRIPT };
