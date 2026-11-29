/**
 * Keep the installed app lean: the renderer is already bundled, and the daemon
 * bundle only needs the two native modules. Electron provides the Node runtime.
 */
const fs = require('node:fs');
const path = require('node:path');

const keepModules = new Set(['better-sqlite3', 'node-pty']);

function rm(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

module.exports = async function afterPack(context) {
  const appDir = path.join(context.appOutDir, 'resources', 'app');
  const modules = path.join(appDir, 'node_modules');

  if (fs.existsSync(modules)) {
    for (const entry of fs.readdirSync(modules)) {
      if (!keepModules.has(entry)) rm(path.join(modules, entry));
    }
  }

  // Everything below is Windows-x64 specific: other targets keep their own
  // prebuilds/locales so mac and linux builds are not broken by this step.
  const archIsX64 = context.arch === 'x64' || context.arch === 1;
  const isWindowsX64 = context.electronPlatformName === 'win32' && archIsX64;
  if (!isWindowsX64) return;

  // One Windows x64 prebuild per native module; drop other platforms and symbols.
  const sqlite = path.join(modules, 'better-sqlite3');
  if (fs.existsSync(sqlite)) {
    rm(path.join(sqlite, 'deps'));
    rm(path.join(sqlite, 'src'));
    const prebuilds = path.join(sqlite, 'prebuilds');
    if (fs.existsSync(prebuilds)) {
      for (const file of fs.readdirSync(prebuilds)) {
        if (file !== 'win32-x64.node') rm(path.join(prebuilds, file));
      }
    }
  }

  const pty = path.join(modules, 'node-pty');
  if (fs.existsSync(pty)) {
    rm(path.join(pty, 'build'));
    rm(path.join(pty, 'deps'));
    rm(path.join(pty, 'src'));
    rm(path.join(pty, 'node_modules'));
    const prebuilds = path.join(pty, 'prebuilds');
    if (fs.existsSync(prebuilds)) {
      for (const entry of fs.readdirSync(prebuilds)) {
        if (entry !== 'win32-x64') rm(path.join(prebuilds, entry));
      }
    }
    const ptyX64 = path.join(pty, 'prebuilds', 'win32-x64');
    if (fs.existsSync(ptyX64)) {
      for (const file of fs.readdirSync(ptyX64)) {
        if (file.endsWith('.pdb')) rm(path.join(ptyX64, file));
      }
    }
    const conptyRoot = path.join(pty, 'third_party', 'conpty');
    if (fs.existsSync(conptyRoot)) {
      for (const version of fs.readdirSync(conptyRoot)) {
        const versionDir = path.join(conptyRoot, version);
        for (const arch of fs.readdirSync(versionDir)) {
          if (arch !== 'win10-x64') rm(path.join(versionDir, arch));
        }
      }
    }
  }

  const locales = path.join(context.appOutDir, 'locales');
  if (fs.existsSync(locales)) {
    for (const file of fs.readdirSync(locales)) {
      if (file !== 'en-US.pak') rm(path.join(locales, file));
    }
  }

  rm(path.join(context.appOutDir, 'resources', 'runtime'));
};
