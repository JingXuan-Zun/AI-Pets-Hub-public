const path = require('path');
const fs = require('fs');
const { clipboard, ClipboardItem, nativeImage, powerSaveBlocker, shell } = require('electron');
const { writeImageToClipboard } = require('../chatImageSave.cjs');
const { createSensitivePathPolicy } = require('../sensitivePathPolicy.cjs');
const { createAppAudioService } = require('./appAudioService.cjs');
const { createAudioOutputService } = require('./audioOutputService.cjs');
const { createClipboardService } = require('./clipboardService.cjs');
const { createComputerStatusService } = require('./computerStatusService.cjs');
const { createDisplaySettingsService } = require('./displaySettingsService.cjs');
const { createFileControlService } = require('./fileControlService.cjs');
const { createMediaControlService } = require('./mediaControlService.cjs');
const { createPictureFileService } = require('./pictureFileService.cjs');
const { createFolderRules, createProgramBelongings } = require('./programBelongings.cjs');
const { createProgramEndService } = require('./programEndService.cjs');
const { createProgramManageService } = require('./programManageService.cjs');
const { createRecordingFileService } = require('./recordingFileService.cjs');
const { createScreenBrightnessService } = require('./screenBrightnessService.cjs');
const { createSystemSwitchService } = require('./systemSwitchService.cjs');
const { createWindowArrangeService } = require('./windowArrangeService.cjs');

/** One door for the small controls of the computer: { kind, ...request }. */
function registerComputerControlIpc({ app, ipcMain, runtimeLogger }) {
  const log = (message, details) => runtimeLogger?.log('backend', 'computer-control', message, details);
  const policy = createSensitivePathPolicy({ extraRoots: [app.getPath('userData')] });
  const checkPicture = (file) => {
    if (!path.isAbsolute(file) || !/\.(?:bmp|gif|jpe?g|png|tiff?|webp)$/iu.test(file)) return '要写图片文件的完整路径。';
    return !policy.isSensitivePath(file) && fs.existsSync(file) ? null : '找不到这张图片。';
  };
  const controls = {
    appAudio: createAppAudioService({ log }),
    audioOutput: createAudioOutputService({ log }),
    brightness: createScreenBrightnessService({ log }),
    clipboard: createClipboardService({ clipboard, ClipboardItem, nativeImage, writeImage: writeImageToClipboard }),
    display: createDisplaySettingsService({ checkPicture, log }),
    files: createFileControlService({ isSensitivePath: (target) => policy.isSensitivePath(target), log }),
    media: createMediaControlService({ log }),
    pictureFile: createPictureFileService({ app, isSensitivePath: (target) => policy.isSensitivePath(target) }),
    program: createProgramEndService({ log, ownPaths: [path.dirname(process.execPath), app.getAppPath()] }),
    programs: createProgramManageService({
      belongings: createProgramBelongings({ rules: createFolderRules({ isSensitivePath: (target) => policy.isSensitivePath(target) }) }),
      log, ownNames: ['AI Pets Hub'], recordsFile: path.join(app.getPath('userData'), 'program-leftovers.json'), trashItem: (target) => shell.trashItem(target),
    }),
    recording: createRecordingFileService({ app }),
    status: createComputerStatusService(),
    system: createSystemSwitchService({ log, openExternal: (url) => shell.openExternal(url), powerSaveBlocker }),
    window: createWindowArrangeService({ log }),
  };
  // Not through the logging wrapper: it writes the arguments down, and here they are what the user
  // copied, wrote or recorded. Only what was done is logged.
  ipcMain.handle('desktop-pet:computer-control', async (_event, payload) => {
    const { kind, ...request } = payload ?? {};
    if (!Object.hasOwn(controls, kind)) return { error: `不支持：${kind}`, ok: false };
    const result = await controls[kind](request);
    if (request.action !== 'append') log(String(kind), { action: typeof request.action === 'string' ? request.action : undefined, ok: result?.ok });
    return result;
  });
}

module.exports = { registerComputerControlIpc };
