const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createSensitivePathPolicy } = require('./sensitivePathPolicy.cjs');
const { resolveVoiceRootPath } = require('./localVoiceLibrary.cjs');
const { resolveAppHome } = require('./appHome.cjs');

// Where to start looking when the user asks about something on the computer: the usual user
// folders, the drives, and this app's own folders (voice packs, speech recognition). Without
// it the character had no starting path and answered “I don't know where” instead of looking.
// Private app data (config, chats) stays excluded, same as for the file tools.

function exists(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function listDrives() {
  if (process.platform !== 'win32') return ['/'];
  return 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter) => `${letter}:\\`).filter(exists);
}

function createKnownFoldersService({ app, projectRoot, protectedRoots = [], findApp = null }) {
  const policy = createSensitivePathPolicy({ extraRoots: protectedRoots });
  const userFolder = (name) => {
    try {
      return app.getPath(name);
    } catch {
      return null;
    }
  };
  // The folder with the pet's big files (beside the portable exe, or "AI Pets Hub Data" for the installed app).
  const appFolder = () => resolveAppHome({ isPackaged: app.isPackaged, projectRoot }).dir;

  return {
    list() {
      const voiceRoot = resolveVoiceRootPath({ app, projectRoot });
      const folders = [
        ['桌面', userFolder('desktop')],
        ['下载', userFolder('downloads')],
        ['文档', userFolder('documents')],
        ['图片', userFolder('pictures')],
        ['视频', userFolder('videos')],
        ['音乐', userFolder('music')],
        ['用户主目录', userFolder('home')],
        ['桌宠程序所在文件夹', appFolder()],
        ['语音包（每个子文件夹是一个语音包）', voiceRoot ? path.join(voiceRoot, 'gpt-sovits') : null],
        ['语音识别模型', voiceRoot ? path.join(voiceRoot, 'stt') : null],
      ]
        .filter(([, folder]) => folder && exists(folder))
        .map(([label, folder]) => ({ label, path: path.resolve(folder) }));
      return { drives: listDrives(), folders, ok: true };
    },
    // Opens a folder, or shows a file selected in its folder. Nothing on disk changes.
    async reveal(shell, target) {
      if (typeof target !== 'string' || !path.isAbsolute(target.trim())) throw new Error('需要完整的绝对路径。');
      const resolved = path.resolve(target.trim());
      if (policy.isSensitivePath(resolved)) throw new Error('这个位置存放着私密数据，不能打开。');
      let stat;
      try {
        stat = fs.statSync(resolved);
      } catch {
        throw new Error(`找不到 ${resolved}。`);
      }
      if (stat.isDirectory()) {
        const error = await shell.openPath(resolved);
        if (error) throw new Error(error);
      } else {
        shell.showItemInFolder(resolved);
      }
      return { kind: stat.isDirectory() ? 'directory' : 'file', ok: true, path: resolved };
    },
    // Opens a document in its program (or in Notepad when asked). She used to run
    // `notepad.exe "<path>"` as a shell command, so the card showed a command line
    // (benchmark 2026-11-05). Programs and scripts are not opened this way.
    async openFile(shell, target, app, spawnProcess = spawn) {
      if (typeof target !== 'string' || !path.isAbsolute(target.trim())) throw new Error('需要完整的绝对路径。');
      const resolved = path.resolve(target.trim());
      if (policy.isSensitivePath(resolved)) throw new Error('这个位置存放着私密数据，不能打开。');
      let stat;
      try {
        stat = fs.statSync(resolved);
      } catch {
        throw new Error(`找不到 ${resolved}。`);
      }
      if (stat.isDirectory()) throw new Error('这是文件夹，用 open 打开文件夹。');
      if (RUNNABLE_EXTENSIONS.test(resolved)) throw new Error('这是程序或脚本，不能用打开文件的方式运行；要启动软件请用 launch_app。');
      const wanted = typeof app === 'string' ? app.trim() : '';
      if (wanted) {
        // Any installed program (audit 12-01, item 3: only Notepad worked, "用 WPS 打开" failed):
        // found the way launch_app finds it (names, Chinese aliases), started with the file.
        const exe = NOTEPAD_NAMES.has(wanted.toLowerCase()) ? 'notepad.exe' : await resolveProgramExe(wanted, findApp, shell);
        if (!exe) throw new Error(`没找到能打开文件的程序「${wanted}」（或者它是商店应用，不能指定打开文件）。可以不写 app，用默认程序打开。`);
        const child = spawnProcess(exe, [resolved], { detached: true, stdio: 'ignore', windowsHide: false });
        child.unref?.();
        return { app: path.basename(exe, path.extname(exe)), ok: true, path: resolved };
      }
      const error = await shell.openPath(resolved);
      if (error) throw new Error(error);
      return { app: 'default', ok: true, path: resolved };
    },
  };
}

const RUNNABLE_EXTENSIONS = /\.(?:exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|lnk|url|hta|cpl|reg|jar|appref-ms)$/iu;
const NOTEPAD_NAMES = new Set(['notepad', 'notepad.exe', '记事本']);

/** The .exe of an installed program by name (shortcuts followed); null for none or a store app. */
async function resolveProgramExe(name, findApp, shell) {
  if (/^[a-z]:\\.+\.exe$/iu.test(name) && fs.existsSync(name)) return name;
  if (typeof findApp !== 'function') return null;
  let entries = [];
  try { entries = await findApp(name); } catch { return null; }
  for (const entry of Array.isArray(entries) ? entries : []) {
    const candidate = String(entry?.path || '');
    if (/\.exe$/iu.test(candidate) && fs.existsSync(candidate)) return candidate;
    if (/\.lnk$/iu.test(candidate)) {
      try {
        const target = shell.readShortcutLink(candidate).target;
        if (/\.exe$/iu.test(target) && fs.existsSync(target)) return target;
      } catch { /* not a readable shortcut */ }
    }
  }
  return null;
}

function registerKnownFoldersIpcHandlers({ ipcMain, service, shell }) {
  const handle = (channel, handler) => {
    ipcMain.handle(channel, async (_event, request) => {
      try {
        return await handler(request ?? {});
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error), ok: false };
      }
    });
  };

  handle('desktop-pet:known-folders-list', () => service.list());
  handle('desktop-pet:known-folders-reveal', (request) => service.reveal(shell, request.path));
  handle('desktop-pet:known-folders-open-file', (request) => service.openFile(shell, request.path, request.app));
}

module.exports = { createKnownFoldersService, registerKnownFoldersIpcHandlers, resolveProgramExe };
