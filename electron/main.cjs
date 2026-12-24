const {
  app,
  desktopCapturer,
  dialog,
  ipcMain,
  session,
  safeStorage,
  screen,
  shell,
} = require('electron');
// When this run of the app began: chat history from before it happened before the computer /
// app was closed and opened again (src/components/chat/chatHistoryTimeline.ts).
const APP_STARTED_AT = Date.now();
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const { createCapturePowerShellRunner } = require('./capture/powerShellRunner.cjs');
const { registerScreenTextRecognitionIpc } = require('./screenTextRecognition.cjs');
const { registerCaptureSourceImageIpc } = require('./captureSourceImage.cjs');
const { createAppLauncherService } = require('./appLauncherService.cjs');
const { createAppUsageMetricsService } = require('./appUsageMetricsService.cjs');
const { createBrowserTtsService } = require('./browserTtsService.cjs');
const { CAPTURE_SOURCE_EMPTY_THUMBNAIL_SIZE, createCaptureService } = require('./captureService.cjs');
const { createAreaPickerService } = require('./areaPickerService.cjs');
const { createBrowserSearchService } = require('./browserSearchService.cjs');
const { createControlledCommandService } = require('./controlledCommandService.cjs');
const { createDesktopIconService } = require('./desktopIconService.cjs');
const { createDesktopInputService } = require('./desktopInputService.cjs');
const { createElevatedInputBroker, registerElevatedInputIpcHandlers } = require('./elevatedInputBroker.cjs');
const { createExpressionLibraryService } = require('./expressionLibraryService.cjs');
const { registerExpressionLibraryIpcHandlers } = require('./expressionLibraryIpcHandlers.cjs');
const { createDataBackupService, registerDataBackupIpcHandlers } = require('./dataBackupIpcHandlers.cjs');
const { createKnownFoldersService, registerKnownFoldersIpcHandlers } = require('./knownFoldersIpcHandlers.cjs');
const { createComfyUiService, registerComfyUiIpcHandlers } = require('./comfyUiService.cjs');
const { createAutoLaunchService, registerAutoLaunchIpcHandlers } = require('./autoLaunchService.cjs');
const { registerChatImageSaveIpcHandlers } = require('./chatImageSave.cjs');
const { createDevAgentService, registerDevAgentIpcHandlers } = require('./devAgentService.cjs');
const { createSnowLumaService, registerSnowLumaIpcHandlers } = require('./snowLumaService.cjs');
const { createPluginPackageService, registerPluginPackageIpcHandlers } = require('./pluginPackageService.cjs');
const { createPluginApiService, createPluginSecretStore, registerPluginApiIpcHandlers } = require('./pluginApiService.cjs');
const { startAppUpdates } = require('./appUpdateIpc.cjs');
const { createWeixinBridgeService, registerWeixinBridgeIpcHandlers } = require('./weixinBridgeService.cjs');
const { createPhoneAppServer, registerPhoneAppIpcHandlers } = require('./phoneAppServer.cjs');
const { buildPhoneSyncBundle, createOfflineContextRequester } = require('./phoneAppSyncBundle.cjs');
const { createGptSovitsService } = require('./gptSovitsService.cjs');
const { registerGptSovitsIpcHandlers } = require('./gptSovitsIpcHandlers.cjs');
const { createStarterVoiceInstaller } = require('./starterVoiceInstall.cjs');
const { createSystemExpressionCatalogService } = require('./systemExpressionCatalog.cjs');
const { registerDesktopPetIpcHandlers } = require('./ipcHandlers.cjs');
const { createTrustedIpcMain, installNavigationGuards } = require('./ipcSenderGuard.cjs');
const { createLocalFileSystemService } = require('./localFileSystemService.cjs');
const { createSequenceAssetStore } = require('./sequenceAssetStore.cjs');
const { resolveModelAssetRoot, MODEL_ASSET_DIRECTORY_NAME, LEGACY_MODEL_ASSET_DIRECTORY_NAME } = require('./modelAssetRoot.cjs');
const { createLocalProjectInspectorService } = require('./localProjectInspectorService.cjs');
const { registerLocalModelProtocol } = require('./localModelProtocol.cjs');
const { createLocalVoiceLibrary } = require('./localVoiceLibrary.cjs');
const { createLocalVoiceRuntime } = require('./localVoiceRuntime.cjs');
const { createDeepSeekHarnessRuntimeService } = require('./deepseekHarnessRuntimeService.cjs');
const { createMcpConfigService } = require('./mcpConfigService.cjs');
const { MCP_HISTORY_FILE_NAME, createMcpHistoryService } = require('./mcpHistoryService.cjs');
const { applyMcpPackagedDiagnosticArgs } = require('./mcpPackagedDiagnosticArgs.cjs');
const { writePackagedMcpBootMarker } = require('./mcpPackagedRuntimeDiagnostic.cjs');
const { installPackagedQuitTrace } = require('./packagedQuitTrace.cjs');
const { schedulePackagedSoakAutoQuit } = require('./packagedSoakAutoQuit.cjs');
const {
  isMcpPackagedReadOnlyCallProbeEnabled,
  runMcpPackagedReadOnlyCallProbe,
  scheduleMcpPackagedReadOnlyCallProbe,
} = require('./mcpPackagedReadOnlyCallProbe.cjs');
const { createMcpServerHealthService } = require('./mcpServerHealthService.cjs');
const { createMcpServerDiagnosticsService } = require('./mcpServerDiagnosticsService.cjs');
const { createMcpServerEnvironmentPreflightService } = require('./mcpServerEnvironmentPreflightService.cjs');
const { createMcpSoakReadinessService } = require('./mcpSoakReadinessService.cjs');
const { createMcpStdioClientService } = require('./mcpStdioClientService.cjs');
const { createPersistedConfigStore } = require('./persistedConfigStore.cjs');
const { createPersistedChatHistoryStore } = require('./persistedChatHistoryStore.cjs');
const { createNeuralPersonaFileStore } = require('./neuralPersonaFileStore.cjs');
const {
  applyNeuralPersonaPackagedProbeArgs,
  isNeuralPersonaPackagedProbeEnabled,
  runNeuralPersonaPackagedPersistenceProbe,
} = require('./neuralPersonaPackagedPersistenceProbe.cjs');
const { createRuntimeLogger } = require('./runtimeLogger.cjs');
const { createSystemInfoService } = require('./systemInfoService.cjs');
const { createUnityBridgeService } = require('./unityBridgeService.cjs');
const { createUnityRuntimeProcessService } = require('./unityRuntimeProcessService.cjs');
const { createWindowManager } = require('./windowManager.cjs');

applyMcpPackagedDiagnosticArgs(process.env, process.argv);
applyNeuralPersonaPackagedProbeArgs(process.env, process.argv);

const appProcessStartedAt = Date.now();

const shouldUseWindowsTransparentOverlayCompatibility = process.platform === 'win32'
  && process.env.DESKTOP_PET_ENABLE_TRANSPARENT_OVERLAY_COMPAT === '1'
  && process.env.DESKTOP_PET_DISABLE_TRANSPARENT_OVERLAY_COMPAT !== '1';
if (
  process.platform === 'win32'
  && (
    shouldUseWindowsTransparentOverlayCompatibility
    || process.env.DESKTOP_PET_FORCE_DISABLE_GPU_COMPOSITING === '1'
  )
) {
  // Explicit fallback for Windows layered transparent overlays over browser video.
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-direct-composition');
}

// Laptops with two GPUs (12-02, user: settings, sliders and the 3D brain stutter): Electron drew
// on the integrated Intel GPU while the NVIDIA one sat idle; the full-screen transparent pet
// window and the panels saturated it (every window ~22 fps). Ask for the discrete GPU on Windows.
// DESKTOP_PET_POWER_SAVING_GPU=1 keeps the integrated one (longer battery life).
if (process.platform === 'win32' && process.env.DESKTOP_PET_POWER_SAVING_GPU !== '1') {
  app.commandLine.appendSwitch('force_high_performance_gpu');
}

const isLocalTest = process.env.DESKTOP_PET_LOCAL_TEST === '1';
const shouldClearRendererStartupCodeCache = process.env.DESKTOP_PET_CLEAR_RENDERER_CODE_CACHE === '1';
const shouldAutoOpenSettingsInLocalTest = isLocalTest && process.env.DESKTOP_PET_LOCAL_TEST_OPEN_SETTINGS === '1';
// Drag tracing is opt-in because its synchronous runtime log is too expensive
// for a high-frequency pointer stream.
const dragDiagnosticsEnabled = process.env.DESKTOP_PET_DRAG_DIAGNOSTICS === '1'
  || process.argv.includes('--drag-diagnostics');
const runtimeLogDirOverride = (process.env.DESKTOP_PET_RUNTIME_LOG_DIR || '').trim();
const live2DDragProbeEnabled = process.env.DESKTOP_PET_LIVE2D_DRAG_PROBE === '1'
  || process.argv.includes('--live2d-drag-probe');
const localTestConfigPath = isLocalTest
  ? (process.env.DESKTOP_PET_LOCAL_TEST_CONFIG_PATH || '').trim()
  : '';
const localTestDebugModelPath = isLocalTest
  ? (process.env.DESKTOP_PET_LOCAL_TEST_DEBUG_MODEL_PATH || '').trim()
  : '';
const captureMainWindowPathOverride = (process.env.DESKTOP_PET_CAPTURE_MAIN_WINDOW_PATH || '').trim();
const captureMainWindowPath = isLocalTest
  ? ((process.env.DESKTOP_PET_LOCAL_TEST_CAPTURE_MAIN_WINDOW_PATH || '').trim() || captureMainWindowPathOverride)
  : captureMainWindowPathOverride;
const packagedProfileRoot = !isLocalTest && app.isPackaged
  ? (
    process.env.DESKTOP_PET_NEURAL_PERSONA_PROBE_USER_DATA_DIR
    || process.env.DESKTOP_PET_PACKAGED_USER_DATA_DIR
    || ''
  ).trim()
  : '';
const runtimeLogRoot = isLocalTest
  ? (runtimeLogDirOverride || process.env.DESKTOP_PET_LOCAL_TEST_LOG_DIR || path.join(__dirname, '..', '.desktop-test-runtime'))
  : (
    runtimeLogDirOverride
    || (packagedProfileRoot
      ? path.join(path.resolve(packagedProfileRoot), 'runtime-logs')
      : (dragDiagnosticsEnabled || live2DDragProbeEnabled
        ? path.join(
          app.getPath('userData'),
          live2DDragProbeEnabled ? 'live2d-drag-probe' : 'drag-diagnostics-v2',
        )
        : null))
  );
const localTestProfileRoot = isLocalTest
  ? (process.env.DESKTOP_PET_LOCAL_TEST_PROFILE_DIR || path.join(__dirname, '..', '.desktop-test-profile'))
  : null;
if (runtimeLogRoot) {
  app.commandLine.appendSwitch('enable-logging');
  app.commandLine.appendSwitch(
    'log-file',
    path.join(runtimeLogRoot, isLocalTest ? 'electron-local-test.log' : 'electron-main.log'),
  );
}
if (isLocalTest) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-http-cache');
  app.commandLine.appendSwitch('disk-cache-size', '1');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,NetworkServiceSandbox');
  app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess');
  app.setPath('userData', localTestProfileRoot);
  app.setPath('crashDumps', path.join(localTestProfileRoot, 'crashDumps'));
} else {
  // The pet window is a full-screen transparent overlay. Chromium's native occlusion check
  // treats a chat or settings window opened above it as covered and stops painting it: the
  // window then shows on the taskbar, draws nothing, and still swallows clicks meant for other
  // programs. Local tests already turned the check off; normal runs need the same.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}
// A separate profile for a normal development run (e.g. a clean demo profile for recording
// a video): same GPU, renderer and behaviour as usual, only the data folder differs.
const devUserDataDir = !app.isPackaged && !isLocalTest
  ? (process.env.DESKTOP_PET_DEV_USER_DATA_DIR || '').trim()
  : '';
if (devUserDataDir) {
  app.setPath('userData', path.resolve(devUserDataDir));
  app.setPath('crashDumps', path.join(path.resolve(devUserDataDir), 'crashDumps'));
}
if (packagedProfileRoot) {
  app.setPath('userData', path.resolve(packagedProfileRoot));
  app.setPath('crashDumps', path.join(path.resolve(packagedProfileRoot), 'crashDumps'));
}

const isDev = !app.isPackaged && !isLocalTest;
const shouldRunPackagedReadOnlyHeadlessProbe = !isDev
  && !isLocalTest
  && isMcpPackagedReadOnlyCallProbeEnabled(process.env)
  && process.env.DESKTOP_PET_MCP_PACKAGED_READ_ONLY_CALL_HEADLESS === '1';
const shouldRunNeuralPersonaPackagedProbe = !isDev
  && !isLocalTest
  && isNeuralPersonaPackagedProbeEnabled(process.env);
writePackagedMcpBootMarker({
  appIsPackaged: app.isPackaged,
  env: process.env,
  headlessProbeRequested: shouldRunPackagedReadOnlyHeadlessProbe,
  isDev,
  isLocalTest,
});
let appIsQuitting = false;
const runtimeLogPath = runtimeLogRoot
  ? path.join(runtimeLogRoot, isLocalTest ? 'local-test-main.log' : 'desktop-pet-main.log')
  : null;
const localTestSessionPartition = isLocalTest ? 'desktop-pet-local-test' : null;
const BUILD_INFO_FILE_PATH = path.join(__dirname, '..', 'build-info.json');

function loadBuildInfo() {
  try {
    const parsed = JSON.parse(fs.readFileSync(BUILD_INFO_FILE_PATH, 'utf8'));
    return {
      buildId: typeof parsed?.buildId === 'string' && parsed.buildId.trim()
        ? parsed.buildId.trim()
        : 'unidentified',
      builtAt: typeof parsed?.builtAt === 'string' && parsed.builtAt.trim()
        ? parsed.builtAt.trim()
        : null,
    };
  } catch {
    return { buildId: isDev ? 'development' : 'unidentified', builtAt: null };
  }
}

const buildInfo = loadBuildInfo();
const importedModelAssetRoot = resolveModelAssetRoot({
  isPackaged: app.isPackaged,
  execPath: process.execPath,
  projectRoot: path.join(__dirname, '..'),
});

function cleanupPriorResetDirectories() {
  const userDataPath = path.resolve(app.getPath('userData'));
  const parentPath = path.dirname(userDataPath);
  const sequenceAssetPath = path.join(
    importedModelAssetRoot,
    MODEL_ASSET_DIRECTORY_NAME,
  );
  const resetPrefixesByParentPath = new Map([
    [parentPath, [`${path.basename(userDataPath)}.reset-`]],
    [path.dirname(sequenceAssetPath), [`${path.basename(sequenceAssetPath)}.reset-`, `${LEGACY_MODEL_ASSET_DIRECTORY_NAME}.reset-`]],
  ]);
  try {
    resetPrefixesByParentPath.forEach((prefixes, directoryPath) => {
      fs.readdirSync(directoryPath, { withFileTypes: true })
        .filter((entry) => prefixes.some((prefix) => entry.name.startsWith(prefix)))
        .forEach((entry) => fs.rmSync(path.join(directoryPath, entry.name), { force: true, recursive: true }));
    });
  } catch {
    // A stale reset directory is harmless; retry next time the app starts.
  }
}

cleanupPriorResetDirectories();

function clearDesktopPetUserDataAndRelaunch() {
  const userDataPath = path.resolve(app.getPath('userData'));
  const parentPath = path.dirname(userDataPath);
  const directoryName = path.basename(userDataPath);
  if (!directoryName || userDataPath === parentPath) {
    throw new Error('Refused to clear an invalid application data directory.');
  }

  const resetToken = Date.now();
  const sequenceAssetPath = path.join(
    importedModelAssetRoot,
    MODEL_ASSET_DIRECTORY_NAME,
  );
  const moveToResetPath = (sourcePath) => {
    if (!fs.existsSync(sourcePath)) return;
    fs.renameSync(sourcePath, path.join(path.dirname(sourcePath), `${path.basename(sourcePath)}.reset-${resetToken}`));
  };

  moveToResetPath(userDataPath);
  moveToResetPath(sequenceAssetPath);
  moveToResetPath(path.join(importedModelAssetRoot, LEGACY_MODEL_ASSET_DIRECTORY_NAME));

  require('./relaunchApp.cjs').relaunchApp(app);
  app.exit(0);
  return { ok: true };
}

function extractLocalTestConfigPayload(rawConfigText) {
  const parsedValue = JSON.parse(rawConfigText);
  if (
    parsedValue
    && typeof parsedValue === 'object'
    && !Array.isArray(parsedValue)
    && parsedValue.config
    && typeof parsedValue.config === 'object'
    && !Array.isArray(parsedValue.config)
  ) {
    return parsedValue.config;
  }

  return parsedValue;
}

function appendRuntimeLog(message) {
  if (!runtimeLogPath) {
    return;
  }

  try {
    fs.mkdirSync(path.dirname(runtimeLogPath), { recursive: true });
    fs.appendFileSync(runtimeLogPath, `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    // Ignore runtime logging errors.
  }
}

let incidentHub = null;
const runtimeLogger = createRuntimeLogger({
  persist: appendRuntimeLog,
  onLog: (entry) => incidentHub?.onLogEntry(entry),
});
if (global.__userDataMigration && global.__userDataMigration.status !== 'current') {
  runtimeLogger.log('backend', 'main-process', 'data folder check after the rename to AI Pets Hub', global.__userDataMigration);
}
// Errors become incidents ("病例") for Settings → 健康, sent to the developer only with consent.
incidentHub = require('./incidents/incidentHub.cjs').createIncidentHub({
  app,
  getRecentLogs: () => runtimeLogger.getEntries(),
  log: (message, details) => runtimeLogger.log('backend', 'incidents', message, details),
});
installPackagedQuitTrace({
  app,
  isDev,
  isLocalTest,
  log: (message, details) => runtimeLogger.log('backend', 'main-process', message, details),
});
const logSecurity = (message, details) => runtimeLogger.log('backend', 'security', message, details);
installNavigationGuards({ app, shell, log: logSecurity });
const trustedIpcMain = createTrustedIpcMain({ ipcMain, app, log: logSecurity });
const persistedConfigStore = createPersistedConfigStore({
  safeStorage,
  assetRootPath: importedModelAssetRoot,
  userDataPath: app.getPath('userData'),
  log: (message, details) => runtimeLogger.log('backend', 'config', message, details),
});
const persistedChatHistoryStore = createPersistedChatHistoryStore({
  userDataPath: app.getPath('userData'),
  log: (message, details) => runtimeLogger.log('backend', 'chat-history', message, details),
});
const neuralPersonaFileStore = createNeuralPersonaFileStore({
  userDataPath: app.getPath('userData'),
  log: (message, details) => runtimeLogger.log('backend', 'neural-persona', message, details),
});

async function clearRendererStartupCodeCaches(activeSession) {
  if (!shouldClearRendererStartupCodeCache) {
    runtimeLogger.log('backend', 'cache', 'renderer code cache retained for startup');
    return;
  }

  if (!activeSession || typeof activeSession.clearCodeCaches !== 'function') {
    runtimeLogger.log('backend', 'cache', 'renderer code cache clear skipped: unavailable');
    return;
  }

  try {
    await activeSession.clearCodeCaches({ urls: [] });
    runtimeLogger.log('backend', 'cache', 'renderer code cache cleared before window load');
  } catch (error) {
    runtimeLogger.log('backend', 'cache', 'renderer code cache clear failed', error?.stack || error);
  }
}

process.on('uncaughtException', (error) => {
  runtimeLogger.log('backend', 'error', 'uncaughtException', error?.stack || error);
});

process.on('unhandledRejection', (reason) => {
  runtimeLogger.log('backend', 'error', 'unhandledRejection', reason?.stack || reason);
});

runtimeLogger.log(
  'backend',
  'main-process',
  'bootstrap',
  {
    isLocalTest,
    isDev,
    cwd: process.cwd(),
    runtimeLogPath,
    userData: isLocalTest || packagedProfileRoot ? app.getPath('userData') : 'default',
    live2DDragProbeEnabled,
    live2DDragProbeEnv: process.env.DESKTOP_PET_LIVE2D_DRAG_PROBE || '',
    live2DDragProbeArg: process.argv.includes('--live2d-drag-probe'),
    localTestDebugModelPath,
    localTestConfigPath,
    captureMainWindowPath,
    mcpPackagedProductionRunId: process.env.DESKTOP_PET_MCP_PACKAGED_PRODUCTION_RUN_ID || '',
  },
);
runtimeLogger.log('backend', 'config', 'persisted config store ready', persistedConfigStore.getPaths());
runtimeLogger.log('backend', 'chat-history', 'persisted chat history store ready', persistedChatHistoryStore.getPaths());
runtimeLogger.log('backend', 'neural-persona', 'file store ready', neuralPersonaFileStore.getPaths());
if (isLocalTest) {
  runtimeLogger.log(
    'backend',
    'main-process',
    `local-test debug-model-path=${localTestDebugModelPath || '<empty>'} config-path=${localTestConfigPath || '<empty>'} capture-path=${captureMainWindowPath || '<empty>'}`,
  );
}

function loadRenderer(win, query = { desktop: '1' }) {
  const encodedDebugModelPath = localTestDebugModelPath
    ? Buffer.from(localTestDebugModelPath, 'utf8').toString('base64')
    : '';
  const nextQuery = {
    ...query,
    ...(encodedDebugModelPath ? { debugModelPathBase64: encodedDebugModelPath } : {}),
    ...(live2DDragProbeEnabled ? { live2dDragProbe: '1' } : {}),
  };

  if (isDev) {
    const searchParams = new URLSearchParams(nextQuery);
    win.loadURL(`http://127.0.0.1:${Number(process.env.DESKTOP_PET_DEV_PORT) || 3000}/?${searchParams.toString()}`);
    return;
  }

  const fileUrl = pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html'));
  fileUrl.search = new URLSearchParams(nextQuery).toString();
  win.loadURL(fileUrl.toString());
}

const captureService = createCaptureService();
const browserSearchService = createBrowserSearchService({
  app,
  log: (message, details) => runtimeLogger.log('backend', 'browser-search', message, details),
});
const browserTtsService = createBrowserTtsService({
  app,
  log: (message, details) => runtimeLogger.log('backend', 'browser-tts', message, details),
  projectRoot: path.join(__dirname, '..'),
});
const gptSovitsService = createGptSovitsService({
  app,
  log: (message, details) => runtimeLogger.log('backend', 'gpt-sovits', message, details),
  projectRoot: path.join(__dirname, '..'),
});
const appLauncherService = createAppLauncherService({
  app,
  log: (message, details) => runtimeLogger.log('backend', 'app-launcher', message, details),
  screen,
});
const controlledCommandService = createControlledCommandService({
  app,
  log: (message, details) => runtimeLogger.log('backend', 'controlled-command', message, details),
  // The app's own data and its MCP config (the project folder's in development).
  protectedRoots: [app.getPath('userData'), path.join(__dirname, '..', '.desktop-pet-mcp.json'), process.env.DESKTOP_PET_MCP_CONFIG_PATH || ''],
});
const elevatedInputBroker = createElevatedInputBroker({
  log: (message, details) => runtimeLogger.log('backend', 'elevated-input', message, details),
});
const desktopInputService = createDesktopInputService({
  elevatedBroker: elevatedInputBroker,
  log: (message, details) => runtimeLogger.log('backend', 'desktop-input', message, details),
  screen,
});
const desktopIconService = createDesktopIconService({
  app,
  log: (message, details) => runtimeLogger.log('backend', 'desktop-icons', message, details),
  screen,
});
const systemInfoService = createSystemInfoService({
  app,
});
const localProjectInspectorService = createLocalProjectInspectorService({
  log: (message, details) => runtimeLogger.log('backend', 'local-project', message, details),
});
const appUsageMetricsService = createAppUsageMetricsService({
  startedAt: appProcessStartedAt,
  storageDirectory: app.getPath('userData'),
});
const localFileSystemService = createLocalFileSystemService({
  log: (message, details) => runtimeLogger.log('backend', 'local-files', message, details),
  // Config, chat history and persona data stay out of reach of agent file tools.
  protectedRoots: [app.getPath('userData')],
});
const sequenceAssetStore = createSequenceAssetStore({
  assetRootPath: importedModelAssetRoot,
  log: (message, details) => runtimeLogger.log('backend', 'sequence-assets', message, details),
});
// The big-files folder (appHome.cjs), the same one imported models use.
const expressionLibraryApplicationDirectory = importedModelAssetRoot;
const expressionLibraryService = createExpressionLibraryService({
  managedRootPath: path.join(expressionLibraryApplicationDirectory, '表情包'),
  userDataPath: app.getPath('userData'),
});
const systemExpressionCatalogService = createSystemExpressionCatalogService({ appPath: app.getAppPath() });
const localVoiceLibrary = createLocalVoiceLibrary({
  app,
  projectRoot: path.join(__dirname, '..'),
});
const localVoiceRuntime = createLocalVoiceRuntime({
  app,
  log: (message) => runtimeLogger.log('backend', 'voice', message),
  localVoiceLibrary,
  projectRoot: path.join(__dirname, '..'),
});
const deepseekHarnessRuntimeService = createDeepSeekHarnessRuntimeService({
  localFileSystemService,
  log: (message, details) => runtimeLogger.log('backend', 'deepseek-harness', message, details),
  runnerRoot: path.join(app.getPath('userData'), 'deepseek-harness-runtime'),
});
const mcpHistoryService = createMcpHistoryService({
  log: (message, details) => runtimeLogger.log('backend', 'mcp-history', message, details),
  storagePath: path.join(app.getPath('userData'), MCP_HISTORY_FILE_NAME),
});
// In a packaged build the app folder is a read-only archive: MCP config (and plugin-installed
// servers) live in userData instead.
if (app.isPackaged && !(process.env.DESKTOP_PET_MCP_CONFIG_PATH || '').trim()) {
  process.env.DESKTOP_PET_MCP_CONFIG_PATH = path.join(app.getPath('userData'), '.desktop-pet-mcp.json');
}
const mcpServerHealthService = createMcpServerHealthService();
const mcpStdioClientService = createMcpStdioClientService({
  health: mcpServerHealthService,
  history: mcpHistoryService,
  idleSessionTimeoutMs: 300_000,
  log: (message, details) => runtimeLogger.log('backend', 'mcp', message, details),
  projectRoot: path.join(__dirname, '..'),
  reuseSessions: true,
});
// Desktop tools run their PowerShell scripts on warm workers instead of starting powershell.exe
// for each one (~0.45 s each, several per step; see powerShellHost.cjs). Warmed a little after
// start so the first task is fast too.
const powerShellHost = require('./powerShellHost.cjs').installSharedPowerShellHost({
  log: (message, details) => runtimeLogger.log('backend', 'powershell-host', message, details),
});
if (powerShellHost) {
  setTimeout(() => {
    powerShellHost.warm();
    // Read the installed-app list once too, so the first "打开…" does not wait ~2 s for it.
    setTimeout(() => { void appLauncherService.listApps().catch(() => {}); }, 3000).unref?.();
  }, 8000).unref?.();
}
app.on('will-quit', () => powerShellHost?.shutdown());
// chrome-devtools brings her browser to the front when it switches tabs; give the focus back
// to whatever the user was using (see herBrowserFocusGuard.cjs).
{
  const { createHerBrowserFocusGuard } = require('./herBrowserFocusGuard.cjs');
  const { createPowerShellExecutor } = require('./appLauncher/powerShellExecutor.cjs');
  const { execFileAsync } = require('./appLauncher/processBridge.cjs');
  const focusGuard = createHerBrowserFocusGuard({
    log: (message, details) => runtimeLogger.log('backend', 'mcp', message, details),
    runPowerShellScript: createPowerShellExecutor({ execFileAsync }).runPowerShellScript,
  });
  const callTool = mcpStdioClientService.callTool.bind(mcpStdioClientService);
  mcpStdioClientService.callTool = (request = {}) => focusGuard.guard(request, () => callTool(request));
}
const mcpConfigService = createMcpConfigService({
  log: (message, details) => runtimeLogger.log('backend', 'mcp-config', message, details),
  onSaved: () => {
    const resetCount = mcpServerHealthService.resetAll();
    const disposedSessions = mcpStdioClientService.dispose('config-save');
    runtimeLogger.log('backend', 'mcp', 'reset MCP state after config save', {
      disposedSessions,
      resetCount,
    });
  },
  projectRoot: path.join(__dirname, '..'),
});
const mcpServerDiagnosticsService = createMcpServerDiagnosticsService({
  health: mcpServerHealthService,
  history: mcpHistoryService,
  log: (message, details) => runtimeLogger.log('backend', 'mcp-diagnostics', message, details),
  projectRoot: path.join(__dirname, '..'),
});
const mcpServerEnvironmentPreflightService = createMcpServerEnvironmentPreflightService({
  projectRoot: path.join(__dirname, '..'),
});
const mcpSoakReadinessService = createMcpSoakReadinessService({
  projectRoot: path.join(__dirname, '..'),
});
const unityRuntimeProcessService = createUnityRuntimeProcessService({
  app,
  log: (message, details) => runtimeLogger.log('backend', 'unity-runtime', message, details),
  projectRoot: path.join(__dirname, '..'),
});
let areaPickerServiceInstance = null;
const areaPickerServiceRef = {
  getAreaPickerWindow: () => areaPickerServiceInstance?.getAreaPickerWindow?.() ?? null,
  getPersistentAreaBorderWindow: () => areaPickerServiceInstance?.getPersistentAreaBorderWindow?.() ?? null,
  refreshPersistentAreaBorder: () => {
    areaPickerServiceInstance?.refreshPersistentAreaBorder?.();
  },
};

const windowManager = createWindowManager({
  areaPickerService: areaPickerServiceRef,
  captureService,
  isDev,
  log: (message) => runtimeLogger.log('backend', 'window', message),
  sessionPartition: localTestSessionPartition,
});
runtimeLogger.setWindowsProvider(() => windowManager.getShellRendererWindows());
const unityBridgeService = createUnityBridgeService({
  log: (message, details) => runtimeLogger.log('backend', 'unity', message, details),
  rendererWindowsProvider: () => windowManager.getShellRendererWindows(),
});
unityBridgeService.start();

areaPickerServiceInstance = createAreaPickerService({
  captureService,
  isQuitting: () => appIsQuitting,
  loadRenderer,
  windowManager,
});

captureService.setShellRendererWindowsProvider(windowManager.getShellRendererWindows);
captureService.setSettingsWindowProvider(windowManager.getSettingsWindow);

registerDesktopPetIpcHandlers({
  app,
  appUsageMetricsService,
  buildInfo,
  appLauncherService,
  areaPickerService: areaPickerServiceInstance,
  browserSearchService,
  browserTtsService,
  clearDesktopPetUserDataAndRelaunch,
  captureService,
  controlledCommandService,
  desktopIconService,
  desktopInputService,
  ipcMain: trustedIpcMain,
  localFileSystemService,
  localProjectInspectorService,
  shell,
  localVoiceLibrary,
  localVoiceRuntime,
  deepseekHarnessRuntimeService,
  mcpConfigService,
  mcpHistoryService,
  mcpServerDiagnosticsService,
  mcpServerEnvironmentPreflightService,
  mcpSoakReadinessService,
  mcpStdioClientService,
  neuralPersonaFileStore,
  persistedConfigStore,
  persistedChatHistoryStore,
  runtimeLogger,
  screen,
  sequenceAssetStore,
  systemInfoService,
  unityBridgeService,
  unityRuntimeProcessService,
  windowManager,
});
registerExpressionLibraryIpcHandlers({
  dialog,
  expressionLibraryService,
  ipcMain: trustedIpcMain,
  shell,
  systemExpressionCatalogService,
});
registerChatImageSaveIpcHandlers({
  BrowserWindow: require('electron').BrowserWindow,
  app,
  clipboard: require('electron').clipboard,
  ClipboardItem: require('electron').ClipboardItem,
  dialog,
  ipcMain: trustedIpcMain,
  nativeImage: require('electron').nativeImage,
});
{
  // Report pictures (src/reports/taskReportTemplate.ts → a hidden sandboxed window → JPEG).
  const { createReportImageRenderer, registerReportImageIpc } = require('./reportImageRenderer.cjs');
  registerReportImageIpc({
    ipcMain: trustedIpcMain,
    renderer: createReportImageRenderer({
      BrowserWindow: require('electron').BrowserWindow,
      log: (message, details) => runtimeLogger.log('backend', 'report', message, details),
      tempDir: app.getPath('temp'),
    }),
  });
}
trustedIpcMain.on('desktop-pet:app-started-at', (event) => { event.returnValue = APP_STARTED_AT; });
// Start with Windows: the Run entry is the only record (see autoLaunchService.cjs).
const autoLaunchService = createAutoLaunchService({
  app,
  isPackaged: app.isPackaged && !isLocalTest,
  log: (message, details) => runtimeLogger.log('backend', 'auto-launch', message, details),
});
registerAutoLaunchIpcHandlers({ ipcMain: trustedIpcMain, service: autoLaunchService });
registerComfyUiIpcHandlers({
  ipcMain: trustedIpcMain,
  service: createComfyUiService({ log: (message, details) => runtimeLogger.log('backend', 'comfyui', message, details) }),
  shell,
  sourceDir: path.join(__dirname, '..', 'resources', 'comfyui-extension', 'ai-desktop-pet-sync'),
  userDataPath: app.getPath('userData'),
});
registerDevAgentIpcHandlers({
  ipcMain: trustedIpcMain,
  service: createDevAgentService({ log: (message, details) => runtimeLogger.log('backend', 'dev-agent', message, details) }),
  shell,
});
const snowLumaService = createSnowLumaService({
  logDirectory: path.join(app.getPath('userData'), 'logs'),
  log: (message, details) => runtimeLogger.log('backend', 'snowluma', message, details),
});
registerSnowLumaIpcHandlers({ dialog, ipcMain: trustedIpcMain, service: snowLumaService, shell });
const weixinBridgeService = createWeixinBridgeService({
  emit: (channel, payload) => windowManager.getShellRendererWindows().forEach((win) => {
    if (win && !win.isDestroyed?.()) win.webContents.send(channel, payload);
  }),
  log: (message, details) => runtimeLogger.log('backend', 'weixin', message, details),
  safeStorage,
  userDataPath: app.getPath('userData'),
});
registerWeixinBridgeIpcHandlers({
  ipcMain: trustedIpcMain,
  log: (message, details) => runtimeLogger.log('backend', 'weixin', message, details),
  service: weixinBridgeService,
});
// Our own phone app (Android) pairs with this PC and connects over the home network.
const requestPhoneOfflineContext = createOfflineContextRequester({
  emit: (channel, payload) => windowManager.getShellRendererWindows().forEach((win) => {
    if (win && !win.isDestroyed?.()) win.webContents.send(channel, payload);
  }),
  ipcMain: trustedIpcMain,
});
const phoneAppServer = createPhoneAppServer({
  emit: (channel, payload) => windowManager.getShellRendererWindows().forEach((win) => {
    if (win && !win.isDestroyed?.()) win.webContents.send(channel, payload);
  }),
  // Personas and model keys for the phone's offline copy, from the decrypted config.
  getSyncBundle: async () => {
    const loaded = persistedConfigStore.load({ includeModelSecrets: true });
    if (!loaded.ok) throw new Error('config-unavailable');
    return buildPhoneSyncBundle(loaded.config, Date.now(), await requestPhoneOfflineContext());
  },
  safeStorage,
  // Files sent from the phone go where the user can find them.
  filesPath: path.join(app.getPath('downloads'), 'AI Pets Hub'),
  log: (message, details) => runtimeLogger.log('backend', 'phone-app', message, details),
  userDataPath: app.getPath('userData'),
});
registerPhoneAppIpcHandlers({
  ipcMain: trustedIpcMain,
  log: (message, details) => runtimeLogger.log('backend', 'phone-app', message, details),
  service: phoneAppServer,
});
void phoneAppServer.autoStart();
const pluginPackageService = createPluginPackageService({
  log: (message, details) => runtimeLogger.log('backend', 'plugins', message, details),
  trashItem: (folder) => shell.trashItem(folder),
  userDataPath: app.getPath('userData'),
});
registerPluginPackageIpcHandlers({
  ipcMain: trustedIpcMain,
  log: (message, details) => runtimeLogger.log('backend', 'plugins', message, details),
  service: pluginPackageService,
});
// API plugins (kind "api"): their calls and their keys stay in this process (2026-11-21).
registerPluginApiIpcHandlers({
  ipcMain: trustedIpcMain,
  log: (message, details) => runtimeLogger.log('backend', 'plugins', message, details),
  service: createPluginApiService({
    listPackages: () => pluginPackageService.list(),
    log: (message, details) => runtimeLogger.log('backend', 'plugins', message, details),
    secretStore: createPluginSecretStore({ safeStorage, userDataPath: app.getPath('userData') }),
  }),
});
registerDataBackupIpcHandlers({
  ipcMain: trustedIpcMain,
  service: createDataBackupService({ backupDirectory: path.join(app.getPath('userData'), 'backups') }),
  shell,
});
registerElevatedInputIpcHandlers({ broker: elevatedInputBroker, ipcMain: trustedIpcMain });
registerKnownFoldersIpcHandlers({
  ipcMain: trustedIpcMain,
  service: createKnownFoldersService({
    app,
    // "用 WPS / VS Code 打开这个文件": programs are found like launch_app finds them.
    findApp: (name) => appLauncherService.searchLocalApps(name, { limit: 5 }),
    projectRoot: path.join(__dirname, '..'),
    protectedRoots: [app.getPath('userData')],
  }),
  shell,
});
registerGptSovitsIpcHandlers({
  gptSovitsService,
  installStarterVoice: createStarterVoiceInstaller({
    app,
    gptSovitsService,
    log: (message, details) => runtimeLogger.log('backend', 'gpt-sovits', message, details),
    projectRoot: path.join(__dirname, '..'),
  }),
  ipcMain: trustedIpcMain,
  log: (message, details) => runtimeLogger.log('backend', 'gpt-sovits', message, details),
});
// Local OCR, used to snap agent clicks onto the exact text the vision model located roughly.
registerScreenTextRecognitionIpc({
  app,
  fs,
  ipcMain: trustedIpcMain,
  path,
  runPowerShellScript: createCapturePowerShellRunner({ app, execFile, fs, path }),
});
// High-resolution source stills; the renderer's getUserMedia grab fails while running as administrator.
registerCaptureSourceImageIpc({ desktopCapturer, ipcMain: trustedIpcMain });

app.on('before-quit', () => {
  appUsageMetricsService.persist();
  // SnowLuma started in the background by the pet goes away with it.
  snowLumaService.stop();
  weixinBridgeService.stop();
  phoneAppServer.stopForQuit();
  const sharedState = windowManager.getSharedState();
  if (Array.isArray(sharedState?.chatState?.messages)) {
    persistedChatHistoryStore.save(sharedState.chatState.messages);
  }
});

const gotSingleInstanceLock = isLocalTest
  || shouldRunPackagedReadOnlyHeadlessProbe
  || shouldRunNeuralPersonaPackagedProbe
  ? true
  : app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    runtimeLogger.log('backend', 'main-process', 'second-instance');
    void windowManager.showOrRecoverMainWindow('second-instance');
  });

  app.whenReady().then(async () => {
    runtimeLogger.log('backend', 'main-process', 'whenReady: begin');
    autoLaunchService.refreshMovedEntry();
    try {
      if (shouldRunNeuralPersonaPackagedProbe) {
        const report = runNeuralPersonaPackagedPersistenceProbe({
          app,
          env: process.env,
          fileStore: neuralPersonaFileStore,
        });
        runtimeLogger.log('backend', 'neural-persona', 'packaged persistence probe complete', report);
        app.exit(report.ok ? 0 : 1);
        return;
      }

      if (shouldRunPackagedReadOnlyHeadlessProbe) {
        runtimeLogger.log('backend', 'mcp', 'packaged read-only MCP headless probe begin');
        const report = await runMcpPackagedReadOnlyCallProbe({
          app,
          env: process.env,
          mcpHistoryService,
          mcpStdioClientService,
        });
        runtimeLogger.log('backend', 'mcp', 'packaged read-only MCP headless probe complete', report.totals);
        app.quit();
        return;
      }

      const activeSession = isLocalTest
        ? session.fromPartition(localTestSessionPartition)
        : session.defaultSession;

      registerLocalModelProtocol({
        session: activeSession,
        log: (message, details) => {
          runtimeLogger.log('backend', 'model', message, details);
        },
      });

      activeSession.setPermissionRequestHandler((_webContents, permission, callback) => {
        if (permission === 'media' || permission === 'display-capture') {
          callback(true);
          return;
        }

        callback(false);
      });

      activeSession.setDisplayMediaRequestHandler((request, callback) => {
        desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: CAPTURE_SOURCE_EMPTY_THUMBNAIL_SIZE,
          fetchWindowIcons: false,
        })
          .then((sources) => {
            if (!sources.length) {
              callback({});
              return;
            }

            // Watch-along asks for sound too: on Windows that is the system audio (what the user hears).
            callback({
              video: sources[0],
              ...(request?.audioRequested && process.platform === 'win32' ? { audio: 'loopback' } : {}),
            });
          })
          .catch(() => {
            callback({});
          });
      });

      await clearRendererStartupCodeCaches(activeSession);

      runtimeLogger.log('backend', 'main-process', 'whenReady: creating main window');
      windowManager.createMainWindow();
      startAppUpdates({
        app,
        dialog,
        // Looking for new versions only in the installed app (a development run tests it on request).
        enabled: (app.isPackaged || process.env.DESKTOP_PET_APP_UPDATE_TEST === '1') && !isLocalTest,
        getMainWindow: () => windowManager.getMainWindow(),
        ipcMain: trustedIpcMain,
        log: (message, details) => runtimeLogger.log('backend', 'app-update', message, details),
      });
      incidentHub.registerIpc(trustedIpcMain, { getMainWindow: () => windowManager.getMainWindow() });
      if ((app.isPackaged || process.env.DESKTOP_PET_INCIDENT_UPLOAD_TEST === '1') && !isLocalTest) incidentHub.startUploads();
      require('./diagnosticsExport.cjs').registerDiagnosticsExport({
        app,
        dialog,
        getLogLines: () => runtimeLogger.getEntries(),
        getMainWindow: () => windowManager.getMainWindow(),
        ipcMain: trustedIpcMain,
        loadMcpConfig: () => mcpConfigService.loadConfig(),
        loadPersistedConfig: () => JSON.parse(fs.readFileSync(persistedConfigStore.getPaths().primaryPath, 'utf8')),
        log: (message, details) => runtimeLogger.log('backend', 'diagnostics', message, details),
        screen,
      });
      if (isLocalTest) {
        if (localTestConfigPath) {
          const injectLocalTestConfigTimer = setTimeout(async () => {
            try {
              const activeMainWindow = windowManager.getMainWindow();
              if (!activeMainWindow || activeMainWindow.isDestroyed()) {
                runtimeLogger.log('backend', 'config', 'local-test config inject skipped: window missing');
                return;
              }

              const rawConfig = fs.readFileSync(localTestConfigPath, 'utf8').trim();
              if (!rawConfig) {
                runtimeLogger.log('backend', 'config', 'local-test config inject skipped: config empty');
                return;
              }

              const configPayload = extractLocalTestConfigPayload(rawConfig);
              let filePersistResult = null;
              try {
                filePersistResult = persistedConfigStore.save(configPayload);
              } catch (error) {
                filePersistResult = {
                  ok: false,
                  error: error?.stack || String(error),
                };
              }

              const normalizedRawConfig = JSON.stringify(configPayload);
              const injectResult = await activeMainWindow.webContents.executeJavaScript(`
                (() => {
                  try {
                    const key = 'desktop-pet:persisted-config:v1';
                    const next = ${JSON.stringify(normalizedRawConfig)};
                    const current = window.localStorage.getItem(key) || '';
                    if (current === next) {
                      return 'unchanged';
                    }

                    window.localStorage.setItem(key, next);
                    return 'updated';
                  } catch (error) {
                    return String(error);
                  }
                })();
              `, true);

              runtimeLogger.log('backend', 'config', 'local-test config inject result', {
                configPath: localTestConfigPath,
                filePersistResult,
                result: injectResult,
              });

              if (injectResult === 'updated' && !activeMainWindow.isDestroyed()) {
                activeMainWindow.reload();
              }
            } catch (error) {
              runtimeLogger.log('backend', 'config', 'local-test config inject failed', error?.stack || error);
            }
          }, 450);
          if (typeof injectLocalTestConfigTimer.unref === 'function') {
            injectLocalTestConfigTimer.unref();
          }
        }

        const inspectPersistedConfigTimer = setTimeout(async () => {
          try {
            const activeMainWindow = windowManager.getMainWindow();
            if (!activeMainWindow || activeMainWindow.isDestroyed()) {
              runtimeLogger.log('backend', 'config', 'local-test persisted-config inspect skipped: window missing');
              return;
            }

            const persistedConfigRaw = await activeMainWindow.webContents.executeJavaScript(`
              (() => {
                try {
                  return window.localStorage.getItem('desktop-pet:persisted-config:v1') || '';
                } catch (error) {
                  return String(error);
                }
              })();
            `, true);
            const persistedConfigPreview = typeof persistedConfigRaw === 'string'
              ? persistedConfigRaw.slice(0, 1200)
              : String(persistedConfigRaw);

            runtimeLogger.log('backend', 'config', 'local-test persisted-config snapshot', {
              preview: persistedConfigPreview,
              rawLength: typeof persistedConfigRaw === 'string' ? persistedConfigRaw.length : 0,
            });
          } catch (error) {
            runtimeLogger.log('backend', 'config', 'local-test persisted-config inspect failed', error?.stack || error);
          }
        }, 2200);
        if (typeof inspectPersistedConfigTimer.unref === 'function') {
          inspectPersistedConfigTimer.unref();
        }
      }
      if (captureMainWindowPath) {
        if (isLocalTest) {
          const runCanvasProbe = async (label) => {
            try {
              const activeMainWindow = windowManager.getMainWindow();
              if (!activeMainWindow || activeMainWindow.isDestroyed()) {
                runtimeLogger.log('backend', 'model', `${label} canvas probe skipped: window missing`);
                return;
              }

              const probeResult = await activeMainWindow.webContents.executeJavaScript(`
                (() => {
                  try {
                    const canvases = Array.from(document.querySelectorAll('canvas'))
                      .filter((canvas) => canvas instanceof HTMLCanvasElement);
                    if (canvases.length === 0) {
                      return { ok: false, reason: 'no-canvas' };
                    }
                    return {
                      ok: true,
                      canvasCount: canvases.length,
                      canvases: canvases.map((canvas, canvasIndex) => {
                        const rect = canvas.getBoundingClientRect();
                        const probeCanvas = document.createElement('canvas');
                        probeCanvas.width = Math.max(1, Math.min(256, canvas.width || Math.round(rect.width) || 1));
                        probeCanvas.height = Math.max(1, Math.min(256, canvas.height || Math.round(rect.height) || 1));
                        const context = probeCanvas.getContext('2d');
                        if (!context) {
                          return {
                            index: canvasIndex,
                            ok: false,
                            reason: 'no-2d-context',
                          };
                        }

                        context.clearRect(0, 0, probeCanvas.width, probeCanvas.height);
                        context.drawImage(canvas, 0, 0, probeCanvas.width, probeCanvas.height);
                        const { data } = context.getImageData(0, 0, probeCanvas.width, probeCanvas.height);

                        let visiblePixelCount = 0;
                        let nonBlackPixelCount = 0;
                        for (let index = 0; index < data.length; index += 4) {
                          const r = data[index] ?? 0;
                          const g = data[index + 1] ?? 0;
                          const b = data[index + 2] ?? 0;
                          const a = data[index + 3] ?? 0;
                          if (a > 12) {
                            visiblePixelCount += 1;
                          }
                          if ((r + g + b) > 18 && a > 12) {
                            nonBlackPixelCount += 1;
                          }
                        }

                        return {
                          index: canvasIndex,
                          ok: true,
                          canvasHeight: canvas.height,
                          canvasWidth: canvas.width,
                          clientHeight: Math.round(rect.height),
                          clientWidth: Math.round(rect.width),
                          nonBlackPixelCount,
                          probeHeight: probeCanvas.height,
                          probeWidth: probeCanvas.width,
                          visiblePixelCount,
                        };
                      }),
                    };
                  } catch (error) {
                    return {
                      ok: false,
                      reason: error instanceof Error ? error.message : String(error),
                    };
                  }
                })();
              `, true);

              runtimeLogger.log('backend', 'model', `${label} canvas probe`, probeResult);
            } catch (error) {
              runtimeLogger.log('backend', 'model', `${label} canvas probe failed`, error?.stack || error);
            }
          };

          const earlyProbeCanvasTimer = setTimeout(() => {
            void runCanvasProbe('local-test early');
          }, 9000);
          if (typeof earlyProbeCanvasTimer.unref === 'function') {
            earlyProbeCanvasTimer.unref();
          }

          const lateProbeCanvasTimer = setTimeout(() => {
            void runCanvasProbe('local-test late');
          }, 24000);
          if (typeof lateProbeCanvasTimer.unref === 'function') {
            lateProbeCanvasTimer.unref();
          }
        }

        const captureDelayMs = isLocalTest ? 28000 : 9000;
        const captureTimer = setTimeout(async () => {
          try {
            const activeMainWindow = windowManager.getMainWindow();
            if (!activeMainWindow || activeMainWindow.isDestroyed()) {
              runtimeLogger.log('backend', 'model', 'main-window capture skipped: window missing');
              return;
            }

            const image = await activeMainWindow.capturePage();
            fs.mkdirSync(path.dirname(captureMainWindowPath), { recursive: true });
            fs.writeFileSync(captureMainWindowPath, image.toPNG());
            runtimeLogger.log('backend', 'model', 'main-window captured', {
              outputPath: captureMainWindowPath,
            });
          } catch (error) {
            runtimeLogger.log('backend', 'model', 'main-window capture failed', error?.stack || error);
          }
        }, captureDelayMs);
        if (typeof captureTimer.unref === 'function') {
          captureTimer.unref();
        }
      }
      runtimeLogger.log('backend', 'main-process', 'whenReady: creating tray');
      windowManager.createTray();
      if (shouldAutoOpenSettingsInLocalTest) {
        setTimeout(() => {
          void windowManager.openSettingsWindow();
        }, 600);
      }
      if (!isLocalTest && process.env.DESKTOP_PET_PRELOAD_SETTINGS_WINDOW === '1') {
        const preloadSettingsTimer = setTimeout(() => {
          windowManager.preloadSettingsWindow();
        }, 1800);
        if (typeof preloadSettingsTimer.unref === 'function') {
          preloadSettingsTimer.unref();
        }
      }

      const handleDisplayEnvironmentChange = () => {
        captureService.invalidateCaptureSourceCache();
        desktopIconService.invalidate();
        windowManager.resizeWindowForSettings(windowManager.getShellSettingsOpen());
        windowManager.scheduleWindowStackOnTop();
        areaPickerServiceInstance.refreshPersistentAreaBorder();
        captureService.scheduleDisplayEnvironmentBroadcast({
          includeCaptureSources: false,
          windows: windowManager.getShellRendererWindows(),
        });
        windowManager.scheduleSettingsWindowContentRefresh({ forceCaptureSourceRefresh: true });
      };

      screen.on('display-added', handleDisplayEnvironmentChange);
      screen.on('display-removed', handleDisplayEnvironmentChange);
      screen.on('display-metrics-changed', handleDisplayEnvironmentChange);

      app.on('activate', () => {
        runtimeLogger.log('backend', 'main-process', 'activate');
        void windowManager.showOrRecoverMainWindow('activate');
      });
      runtimeLogger.log('backend', 'main-process', 'whenReady: complete');
      schedulePackagedSoakAutoQuit({
        app,
        isDev,
        isLocalTest,
        log: (message, details) => runtimeLogger.log('backend', 'main-process', message, details),
      });
      scheduleMcpPackagedReadOnlyCallProbe({
        app,
        isDev,
        isLocalTest,
        log: (message, details) => runtimeLogger.log('backend', 'mcp', message, details),
        mcpHistoryService,
        mcpStdioClientService,
      });
    } catch (error) {
      runtimeLogger.log('backend', 'main-process', 'whenReady: failed', error?.stack || error);
      throw error;
    }
  });
}

app.on('before-quit', () => {
  runtimeLogger.log('backend', 'main-process', 'before-quit');
  appIsQuitting = true;
  windowManager.setQuitting(true);
  if (typeof localVoiceRuntime.dispose === 'function') {
    localVoiceRuntime.dispose();
  }
  browserTtsService.dispose();
  gptSovitsService.dispose();
  mcpStdioClientService.dispose('app-quit');
  browserSearchService.dispose();
  areaPickerServiceInstance.dispose();
  unityRuntimeProcessService.dispose();
  unityBridgeService.stop();
  windowManager.dispose();
  captureService.dispose();
  // A hidden auxiliary window or a third-party child process can keep the
  // Electron message loop alive after explicit tray exit. Give normal close
  // handlers a short grace period, then terminate the main process cleanly.
  setTimeout(() => {
    if (!app.isReady()) return;
    try { app.exit(0); } catch {}
  }, 3000).unref?.();
});

app.on('will-quit', () => {
  runtimeLogger.log('backend', 'main-process', 'will-quit');
  elevatedInputBroker.stop();
});

app.on('quit', (_event, exitCode) => {
  runtimeLogger.log('backend', 'main-process', 'quit', { exitCode });
});

app.on('render-process-gone', (_event, webContents, details) => {
  const recoveryStarted = windowManager.recoverMainWindowRenderer(webContents, details);
  runtimeLogger.log('backend', 'error', 'render-process-gone', {
    id: webContents.id,
    reason: details.reason,
    exitCode: details.exitCode,
    recoveryStarted,
  });
});

app.on('child-process-gone', (_event, details) => {
  runtimeLogger.log('backend', 'error', 'child-process-gone', details);
});

app.on('window-all-closed', (event) => {
  runtimeLogger.log('backend', 'main-process', 'window-all-closed');
  // Closing a window normally keeps the desktop pet resident, but an explicit
  // tray "Exit" must be allowed to finish the Electron quit lifecycle.
  if (!appIsQuitting) {
    event.preventDefault();
  }
});
