const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktopPetShell', {
  platform: process.platform,
  packaged: process.env.DESKTOP_PET_LOCAL_TEST === '1' || process.env.NODE_ENV === 'production',
  desktopMode: true,
  openModelRequest: (request) => ipcRenderer.invoke('desktop-pet:model-open', request),
  readModelRequest: (id) => ipcRenderer.invoke('desktop-pet:model-read', id),
  cancelModelRequest: (id) => ipcRenderer.invoke('desktop-pet:model-cancel', id),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  loadPersistedConfigSync: () => ipcRenderer.sendSync('desktop-pet:load-persisted-config-sync'),
  appStartedAt: () => Number(ipcRenderer.sendSync('desktop-pet:app-started-at')) || 0,
  autoLaunch: {
    get: () => ipcRenderer.invoke('desktop-pet:auto-launch-get'),
    set: (enabled) => ipcRenderer.invoke('desktop-pet:auto-launch-set', enabled === true),
  },
  savePersistedConfig: (config) => ipcRenderer.invoke('desktop-pet:save-persisted-config', config ?? null),
  probeDeepSeekHarness: (request) => ipcRenderer.invoke('desktop-pet:deepseek-harness-probe', request ?? {}),
  checkDeepSeekHarnessUpdate: (request) => ipcRenderer.invoke('desktop-pet:deepseek-harness-update-check', request ?? {}),
  appUpdate: {
    status: () => ipcRenderer.invoke('desktop-pet:app-update-status'),
    check: () => ipcRenderer.invoke('desktop-pet:app-update-check'),
    download: (version) => ipcRenderer.invoke('desktop-pet:app-update-download', { version }),
    restart: () => ipcRenderer.invoke('desktop-pet:app-update-restart'),
    revert: () => ipcRenderer.invoke('desktop-pet:app-update-revert'),
    stay: () => ipcRenderer.invoke('desktop-pet:app-update-stay'),
    setAutoDownload: (enabled) => ipcRenderer.invoke('desktop-pet:app-update-set-auto', { enabled }),
  },
  exportDiagnostics: () => ipcRenderer.invoke('desktop-pet:export-diagnostics'),
  computerControl: (request) => ipcRenderer.invoke('desktop-pet:computer-control', request ?? {}),
  volumeControl: (request) => ipcRenderer.invoke('desktop-pet:volume-control', request ?? {}),
  powerControl: (request) => ipcRenderer.invoke('desktop-pet:power-control', request ?? {}),
  systemHelper: {
    clearPassword: () => ipcRenderer.invoke('desktop-pet:system-helper', { op: 'clear-password' }),
    install: () => ipcRenderer.invoke('desktop-pet:system-helper', { op: 'install' }),
    setPassword: (password) => ipcRenderer.invoke('desktop-pet:system-helper-password', { password }),
    status: () => ipcRenderer.invoke('desktop-pet:system-helper', { op: 'status' }),
    uninstall: () => ipcRenderer.invoke('desktop-pet:system-helper', { op: 'uninstall' }),
    unlock: () => ipcRenderer.invoke('desktop-pet:system-helper', { op: 'unlock' }),
  },
  incidents: {
    list: () => ipcRenderer.invoke('desktop-pet:incidents-list'),
    get: (fingerprint) => ipcRenderer.invoke('desktop-pet:incidents-get', String(fingerprint ?? '')),
    preview: () => ipcRenderer.invoke('desktop-pet:incidents-preview'),
    setConsent: (value) => ipcRenderer.invoke('desktop-pet:incidents-set-consent', value === 'yes' ? 'yes' : 'no'),
    remove: (fingerprint) => ipcRenderer.invoke('desktop-pet:incidents-remove', String(fingerprint ?? '')),
    uploadNow: () => ipcRenderer.invoke('desktop-pet:incidents-upload-now'),
    onNew: (callback) => {
      const listener = (_event, incident) => callback(incident);
      ipcRenderer.on('desktop-pet:incident-new', listener);
      return () => ipcRenderer.removeListener('desktop-pet:incident-new', listener);
    },
  },
  prepareDeepSeekHarnessProfile: (request) => ipcRenderer.invoke('desktop-pet:deepseek-harness-prepare-profile', request ?? {}),
  validateDeepSeekHarnessSetup: (request) => ipcRenderer.invoke('desktop-pet:deepseek-harness-validate-setup', request ?? {}),
  runDeepSeekHarness: (request) => ipcRenderer.invoke('desktop-pet:deepseek-harness-run', request ?? {}),
  cancelDeepSeekHarness: (request) => ipcRenderer.invoke('desktop-pet:deepseek-harness-cancel', request ?? {}),
  loadPersistedChatHistory: () => ipcRenderer.invoke('desktop-pet:load-persisted-chat-history'),
  savePersistedChatHistory: (messages) => ipcRenderer.invoke('desktop-pet:save-persisted-chat-history', messages ?? []),
  archiveChatHistory: (messages) => ipcRenderer.invoke('desktop-pet:archive-chat-history', messages ?? []),
  reportImage: {
    render: (request) => ipcRenderer.invoke('desktop-pet:render-report-image', {
      height: Number(request?.height), html: String(request?.html ?? ''), width: Number(request?.width),
    }),
  },
  chatImage: {
    copy: (dataUrl) => ipcRenderer.invoke('desktop-pet:chat-image-copy', { dataUrl: String(dataUrl ?? '') }),
    save: (dataUrl, name) => ipcRenderer.invoke('desktop-pet:chat-image-save', { dataUrl: String(dataUrl ?? ''), name: String(name ?? '') }),
  },
  comfyUi: {
    cancel: (runId) => ipcRenderer.invoke('desktop-pet:comfyui-cancel', { runId: String(runId ?? '') }),
    openExtensionFolder: () => ipcRenderer.invoke('desktop-pet:comfyui-open-extension'),
    readSynced: (request) => ipcRenderer.invoke('desktop-pet:comfyui-read-synced', request ?? {}),
    run: (request) => ipcRenderer.invoke('desktop-pet:comfyui-run', request ?? {}),
    test: (request) => ipcRenderer.invoke('desktop-pet:comfyui-test', request ?? {}),
  },
  devAgent: {
    run: (request) => ipcRenderer.invoke('desktop-pet:dev-agent-run', request ?? {}),
    status: (request) => ipcRenderer.invoke('desktop-pet:dev-agent-status', request ?? {}),
    login: (request) => ipcRenderer.invoke('desktop-pet:dev-agent-login', request ?? {}),
    openKeyPage: (url) => ipcRenderer.invoke('desktop-pet:dev-agent-open-key-page', url),
  },
  snowLuma: {
    ensureRunning: (request) => ipcRenderer.invoke('desktop-pet:snowluma-ensure-running', request ?? {}),
    fetchImage: (url) => ipcRenderer.invoke('desktop-pet:qq-fetch-image', String(url ?? '')),
    initialCredentials: () => ipcRenderer.invoke('desktop-pet:snowluma-initial-credentials'),
    wsToken: (request) => ipcRenderer.invoke('desktop-pet:snowluma-ws-token', request ?? {}),
    openWebui: (dir) => ipcRenderer.invoke('desktop-pet:snowluma-open-webui', String(dir ?? '')),
    openDownload: (target) => ipcRenderer.invoke('desktop-pet:snowluma-open-download', String(target ?? '')),
    inspect: (dir) => ipcRenderer.invoke('desktop-pet:snowluma-inspect', dir),
    openLog: () => ipcRenderer.invoke('desktop-pet:snowluma-open-log'),
    status: () => ipcRenderer.invoke('desktop-pet:snowluma-status'),
    stop: () => ipcRenderer.invoke('desktop-pet:snowluma-stop'),
  },
  pickDirectory: (title) => ipcRenderer.invoke('desktop-pet:pick-directory', title),
  /** Phone WeChat through Tencent's official ClawBot channel (electron/weixinBridgeService.cjs). */
  weixin: {
    status: () => ipcRenderer.invoke('desktop-pet:weixin-status'),
    startLogin: (request) => ipcRenderer.invoke('desktop-pet:weixin-start-login', request ?? {}),
    cancelLogin: () => ipcRenderer.invoke('desktop-pet:weixin-cancel-login'),
    submitVerifyCode: (code) => ipcRenderer.invoke('desktop-pet:weixin-verify', { code }),
    start: () => ipcRenderer.invoke('desktop-pet:weixin-start'),
    stop: () => ipcRenderer.invoke('desktop-pet:weixin-stop'),
    updateAccount: (accountId, changes) => ipcRenderer.invoke('desktop-pet:weixin-update-account', { accountId, ...(changes ?? {}) }),
    removeAccount: (accountId) => ipcRenderer.invoke('desktop-pet:weixin-remove-account', { accountId }),
    send: (accountId, text) => ipcRenderer.invoke('desktop-pet:weixin-send', { accountId, text }),
    sendVoice: (accountId, wavBase64, imageBase64) => ipcRenderer.invoke('desktop-pet:weixin-send-voice', { accountId, imageBase64, wavBase64 }),
    sendImage: (accountId, imageBase64) => ipcRenderer.invoke('desktop-pet:weixin-send-image', { accountId, imageBase64 }),
    onStatus: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, status) => callback(status ?? null);
      ipcRenderer.on('desktop-pet:weixin-status-changed', listener);
      return () => ipcRenderer.removeListener('desktop-pet:weixin-status-changed', listener);
    },
    onMessage: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, message) => callback(message ?? null);
      ipcRenderer.on('desktop-pet:weixin-message', listener);
      return () => ipcRenderer.removeListener('desktop-pet:weixin-message', listener);
    },
  },
  /** Our own phone app (Android) over the home network (electron/phoneAppServer.cjs). */
  phoneApp: {
    status: () => ipcRenderer.invoke('desktop-pet:phone-app-status'),
    chatReady: () => ipcRenderer.invoke('desktop-pet:phone-app-chat-ready'),
    start: () => ipcRenderer.invoke('desktop-pet:phone-app-start'),
    stop: () => ipcRenderer.invoke('desktop-pet:phone-app-stop'),
    createPairing: () => ipcRenderer.invoke('desktop-pet:phone-app-create-pairing'),
    cancelPairing: () => ipcRenderer.invoke('desktop-pet:phone-app-cancel-pairing'),
    revokeDevice: (deviceId) => ipcRenderer.invoke('desktop-pet:phone-app-revoke-device', { deviceId }),
    removeDevice: (deviceId) => ipcRenderer.invoke('desktop-pet:phone-app-remove-device', { deviceId }),
    push: (deviceId, event, data) => ipcRenderer.invoke('desktop-pet:phone-app-push', { data, deviceId, event }),
    onStatus: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, status) => callback(status ?? null);
      ipcRenderer.on('desktop-pet:phone-app-status-changed', listener);
      return () => ipcRenderer.removeListener('desktop-pet:phone-app-status-changed', listener);
    },
    onMessage: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, message) => callback(message ?? null);
      ipcRenderer.on('desktop-pet:phone-app-message', listener);
      return () => ipcRenderer.removeListener('desktop-pet:phone-app-message', listener);
    },
    /** The main process asks for the phone's offline copy (personas, memories, knowledge; no keys). */
    onContextRequest: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const listener = (_event, request) => callback(request ?? null);
      ipcRenderer.on('desktop-pet:phone-app-context-request', listener);
      return () => ipcRenderer.removeListener('desktop-pet:phone-app-context-request', listener);
    },
    respondContext: (requestId, context) => ipcRenderer.invoke('desktop-pet:phone-app-context-response', { context, requestId }),
  },
  plugins: {
    list: () => ipcRenderer.invoke('desktop-pet:plugins-list'),
    installFolder: (folder) => ipcRenderer.invoke('desktop-pet:plugins-install-folder', { folder }),
    installGitHub: (url) => ipcRenderer.invoke('desktop-pet:plugins-install-github', { url }),
    inspectLink: (url) => ipcRenderer.invoke('desktop-pet:plugins-inspect-link', { url }),
    uninstall: (id) => ipcRenderer.invoke('desktop-pet:plugins-uninstall', { id }),
    readSkill: (id) => ipcRenderer.invoke('desktop-pet:plugins-read-skill', { id }),
    installMarket: (url, sha256) => ipcRenderer.invoke('desktop-pet:plugins-install-market', { url, sha256 }),
    publish: (id, apiUrl) => ipcRenderer.invoke('desktop-pet:plugins-publish', { id, apiUrl }),
    writeDraft: (id, files) => ipcRenderer.invoke('desktop-pet:plugins-write-draft', { id, files }),
    dshSearch: (query) => ipcRenderer.invoke('desktop-pet:plugins-dsh-search', { query }),
    dshStudy: (name) => ipcRenderer.invoke('desktop-pet:plugins-dsh-study', { name }),
    // API plugins: keys can be saved, checked and removed here, never read back.
    apiCall: (id, tool, args) => ipcRenderer.invoke('desktop-pet:plugins-api-call', { id, tool, args }),
    apiTest: (manifest, tool, args) => ipcRenderer.invoke('desktop-pet:plugins-api-test', { manifest, tool, args }),
    secretStatus: (id) => ipcRenderer.invoke('desktop-pet:plugins-secret-status', { id }),
    setSecret: (id, key, value) => ipcRenderer.invoke('desktop-pet:plugins-secret-set', { id, key, value }),
    clearSecrets: (id) => ipcRenderer.invoke('desktop-pet:plugins-secret-clear', { id }),
  },
  dataBackup: {
    list: () => ipcRenderer.invoke('desktop-pet:data-backup-list'),
    openFolder: () => ipcRenderer.invoke('desktop-pet:data-backup-open-folder'),
    read: (name) => ipcRenderer.invoke('desktop-pet:data-backup-read', { name }),
    save: (text) => ipcRenderer.invoke('desktop-pet:data-backup-save', { text }),
  },
  // Starting the helper always shows the Windows UAC prompt; the chat asks the user first.
  elevatedInput: {
    start: () => ipcRenderer.invoke('desktop-pet:elevated-input-start'),
    status: () => ipcRenderer.invoke('desktop-pet:elevated-input-status'),
    stop: () => ipcRenderer.invoke('desktop-pet:elevated-input-stop'),
  },
  knownFolders: {
    list: () => ipcRenderer.invoke('desktop-pet:known-folders-list'),
    reveal: (targetPath) => ipcRenderer.invoke('desktop-pet:known-folders-reveal', { path: targetPath }),
    openFile: (targetPath, app) => ipcRenderer.invoke('desktop-pet:known-folders-open-file', { app, path: targetPath }),
  },
  getExpressionLibraryState: (request) => ipcRenderer.invoke('desktop-pet:expression-library-get-state', request ?? {}),
  getExpressionReplyCatalog: () => ipcRenderer.invoke('desktop-pet:expression-reply-catalog-get'),
  chooseExpressionLibraryRoot: (request) => ipcRenderer.invoke('desktop-pet:expression-library-choose-root', request ?? {}),
  selectExpressionLibraryMode: (request) => ipcRenderer.invoke('desktop-pet:expression-library-select-mode', request ?? {}),
  rescanExpressionLibrary: () => ipcRenderer.invoke('desktop-pet:expression-library-rescan'),
  createExpressionCategory: (request) => ipcRenderer.invoke('desktop-pet:expression-library-create-category', request ?? {}),
  updateExpressionCategory: (request) => ipcRenderer.invoke('desktop-pet:expression-library-update-category', request ?? {}),
  deleteExpressionCategory: (request) => ipcRenderer.invoke('desktop-pet:expression-library-delete-category', request ?? {}),
  importExpressionImages: (request) => ipcRenderer.invoke('desktop-pet:expression-library-import-images', request ?? {}),
  importExpressionDroppedImages: (request) => ipcRenderer.invoke('desktop-pet:expression-library-import-dropped-images', request ?? {}),
  importExpressionClassifiedRoot: () => ipcRenderer.invoke('desktop-pet:expression-library-import-classified-root'),
  openExpressionCategoryFolder: (request) => ipcRenderer.invoke('desktop-pet:expression-library-open-category-folder', request ?? {}),
  setExpressionAssetStatus: (request) => ipcRenderer.invoke('desktop-pet:expression-library-set-asset-status', request ?? {}),
  moveExpressionAssets: (request) => ipcRenderer.invoke('desktop-pet:expression-library-move-assets', request ?? {}),
  removeExpressionAssets: (request) => ipcRenderer.invoke('desktop-pet:expression-library-remove-assets', request ?? {}),
  undoExpressionBatch: (request) => ipcRenderer.invoke('desktop-pet:expression-library-undo-batch', request ?? {}),
  getExpressionAssetPreview: (request) => ipcRenderer.invoke('desktop-pet:expression-library-get-preview', request ?? {}),
  getAppRuntimeInfo: () => ipcRenderer.invoke('desktop-pet:get-app-runtime-info'),
  resetUserDataAndRelaunch: () => ipcRenderer.invoke('desktop-pet:reset-user-data-and-relaunch'),
  readNeuralPersonaRecord: (request) => ipcRenderer.invoke(
    'desktop-pet:read-neural-persona-record', request ?? {},
  ),
  compareAndSwapNeuralPersonaRecord: (request) => ipcRenderer.invoke(
    'desktop-pet:compare-and-swap-neural-persona-record', request ?? {},
  ),
  onOpenSettings: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = () => callback();
    ipcRenderer.on('desktop-pet:open-settings', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:open-settings', listener);
    };
  },
  setSettingsOpen: (isOpen) => {
    ipcRenderer.send('desktop-pet:set-settings-open', Boolean(isOpen));
  },
  openSettingsWindow: () => {
    ipcRenderer.send('desktop-pet:open-settings-window');
  },
  closeSettingsWindow: () => {
    ipcRenderer.send('desktop-pet:close-settings-window');
  },
  isSettingsWindowOpen: () => ipcRenderer.invoke('desktop-pet:is-settings-window-open'),
  onSettingsWindowState: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, isOpen) => callback(Boolean(isOpen));
    ipcRenderer.on('desktop-pet:settings-window-state', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:settings-window-state', listener);
    };
  },
  openChatWindow: () => {
    ipcRenderer.send('desktop-pet:open-chat-window');
  },
  nudgeChatWindow: () => {
    ipcRenderer.send('desktop-pet:nudge-chat-window');
  },
  closeChatWindow: () => {
    ipcRenderer.send('desktop-pet:close-chat-window');
  },
  setAgentDesktopExecutionActive: (active) => {
    return ipcRenderer.invoke('desktop-pet:set-agent-desktop-execution-active', Boolean(active));
  },
  setCurrentWindowBounds: (bounds) => {
    ipcRenderer.send('desktop-pet:set-current-window-bounds', bounds ?? null);
  },
  minimizeCurrentWindow: () => {
    ipcRenderer.send('desktop-pet:minimize-current-window');
  },
  toggleMaximizeCurrentWindow: () => ipcRenderer.invoke('desktop-pet:toggle-maximize-current-window'),
  isCurrentWindowMaximized: () => ipcRenderer.invoke('desktop-pet:is-current-window-maximized'),
  recognizeScreenText: (request) => ipcRenderer.invoke('desktop-pet:recognize-screen-text', request ?? {}),
  captureRegionText: (request) => ipcRenderer.invoke('desktop-pet:capture-region-text', request ?? {}),
  captureSourceImage: (request) => ipcRenderer.invoke('desktop-pet:capture-source-image', request ?? {}),
  restoreMaximizedWindowForDrag: (request) => ipcRenderer.invoke('desktop-pet:restore-maximized-window-for-drag', request),
  isChatWindowOpen: () => ipcRenderer.invoke('desktop-pet:is-chat-window-open'),
  onChatWindowState: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, isOpen) => callback(Boolean(isOpen));
    ipcRenderer.on('desktop-pet:chat-window-state', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:chat-window-state', listener);
    };
  },
  setPointerPassthrough: (ignore) => {
    ipcRenderer.send('desktop-pet:set-pointer-passthrough', Boolean(ignore));
  },
  setInteractiveRegions: (regions, options) => {
    ipcRenderer.send(
      'desktop-pet:set-interactive-regions',
      Array.isArray(regions) ? regions : [],
      options && typeof options === 'object' ? options : null,
    );
  },
  setPetDragNativeShapeActive: (active) => {
    ipcRenderer.send('desktop-pet:set-pet-drag-native-shape-active', Boolean(active));
  },
  onRefreshNativeInteractiveRegions: (callback) => {
    const listener = (_event, payload) => callback(payload ?? null);
    ipcRenderer.on('desktop-pet:refresh-native-interactive-regions', listener);
    return () => {
      ipcRenderer.removeListener('desktop-pet:refresh-native-interactive-regions', listener);
    };
  },
  markMainWindowReadyToShow: () => {
    ipcRenderer.send('desktop-pet:mark-main-window-ready-to-show');
  },
  syncSharedState: (state) => {
    ipcRenderer.send('desktop-pet:sync-shared-state', state ?? null);
  },
  getSharedState: () => ipcRenderer.invoke('desktop-pet:get-shared-state'),
  onSharedState: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, state) => callback(state ?? null);
    ipcRenderer.on('desktop-pet:shared-state', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:shared-state', listener);
    };
  },
  publishRuntimeWorldPresentationIntent: (intent) => {
    ipcRenderer.send('desktop-pet:publish-runtime-world-presentation-intent', intent ?? null);
  },
  onRuntimeWorldPresentationIntent: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, intent) => callback(intent ?? null);
    ipcRenderer.on('desktop-pet:runtime-world-presentation-intent', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:runtime-world-presentation-intent', listener);
    };
  },
  sendSettingsAction: (action) => {
    ipcRenderer.send('desktop-pet:settings-action', action ?? null);
  },
  onSettingsAction: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, action) => callback(action ?? null);
    ipcRenderer.on('desktop-pet:settings-action', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:settings-action', listener);
    };
  },
  getDisplayEnvironment: (options) => ipcRenderer.invoke('desktop-pet:get-display-environment', options ?? {}),
  onDisplayEnvironmentChange: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, environment) => callback(environment ?? null);
    ipcRenderer.on('desktop-pet:display-environment-change', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:display-environment-change', listener);
    };
  },
  getUnityBridgeStatus: () => ipcRenderer.invoke('desktop-pet:get-unity-bridge-status'),
  sendUnityBridgeCommand: (command) => ipcRenderer.invoke('desktop-pet:send-unity-bridge-command', command ?? null),
  onUnityBridgeStatus: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, status) => callback(status ?? null);
    ipcRenderer.on('desktop-pet:unity-bridge-status', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:unity-bridge-status', listener);
    };
  },
  onUnityBridgeEvent: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, payload) => callback(payload ?? null);
    ipcRenderer.on('desktop-pet:unity-bridge-event', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:unity-bridge-event', listener);
    };
  },
  listDisplays: () => ipcRenderer.invoke('desktop-pet:list-displays'),
  getSystemIdleSeconds: () => ipcRenderer.invoke('desktop-pet:get-system-idle-seconds'),
  getSystemInfo: () => ipcRenderer.invoke('desktop-pet:get-system-info'),
  listCaptureSources: (request) => ipcRenderer.invoke('desktop-pet:list-capture-sources', request ?? {}),
  listDesktopIcons: (options) => ipcRenderer.invoke('desktop-pet:list-desktop-icons', options ?? {}),
  moveDesktopIcon: (request) => ipcRenderer.invoke('desktop-pet:move-desktop-icon', request ?? {}),
  launchLocalApp: (request) => ipcRenderer.invoke('desktop-pet:launch-local-app', request ?? {}),
  getDefaultAppForUri: (request) => ipcRenderer.invoke('desktop-pet:get-default-app-for-uri', request ?? {}),
  listRunningApps: (request) => ipcRenderer.invoke('desktop-pet:list-running-apps', request ?? {}),
  observeWindowsAndApps: (request) => ipcRenderer.invoke('desktop-pet:observe-windows-and-apps', request ?? {}),
  inspectWindowUi: (request) => ipcRenderer.invoke('desktop-pet:inspect-window-ui', request ?? {}),
  invokeWindowUi: (request) => ipcRenderer.invoke('desktop-pet:invoke-window-ui', request ?? {}),
  getActiveWindowInfo: () => ipcRenderer.invoke('desktop-pet:get-active-window-info'),
  focusWindow: (request) => ipcRenderer.invoke('desktop-pet:focus-window', request ?? {}),
  moveWindowToDisplay: (request) => ipcRenderer.invoke('desktop-pet:move-window-to-display', request ?? {}),
  controlWindow: (request) => ipcRenderer.invoke('desktop-pet:control-window', request ?? {}),
  closeWindow: (request) => ipcRenderer.invoke('desktop-pet:close-window', request ?? {}),
  // Her click marker and the double-Esc stop (actionMarkerService.cjs).
  showActionMarker: (request) => ipcRenderer.invoke('desktop-pet:show-action-marker', request ?? {}),
  setActionStopWatch: (active) => ipcRenderer.invoke('desktop-pet:set-action-stop-watch', { active: Boolean(active) }),
  muteActionStopWatch: (ms) => ipcRenderer.invoke('desktop-pet:mute-action-stop-watch', { ms: Number(ms) || 0 }),
  onActionStopRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('desktop-pet:action-stop-requested', listener);
    return () => ipcRenderer.removeListener('desktop-pet:action-stop-requested', listener);
  },
  openResource: (request) => ipcRenderer.invoke('desktop-pet:open-resource', request ?? {}),
  executeDesktopInput: (request) => ipcRenderer.invoke('desktop-pet:execute-desktop-input', request ?? {}),
  runControlledCommand: (request) => ipcRenderer.invoke('desktop-pet:run-controlled-command', request ?? {}),
  cancelControlledCommand: (request) => ipcRenderer.invoke('desktop-pet:cancel-controlled-command', request ?? {}),
  listMcpTools: (request) => ipcRenderer.invoke('desktop-pet:list-mcp-tools', request ?? {}),
  inspectMcpServer: (request) => ipcRenderer.invoke('desktop-pet:inspect-mcp-server', request ?? {}),
  preflightMcpServerEnvironment: (request) => ipcRenderer.invoke('desktop-pet:preflight-mcp-server-environment', request ?? {}),
  callMcpTool: (request) => ipcRenderer.invoke('desktop-pet:call-mcp-tool', request ?? {}),
  cancelMcpToolCall: (request) => ipcRenderer.invoke('desktop-pet:cancel-mcp-tool-call', request ?? {}),
  getMcpSessionStatus: () => ipcRenderer.invoke('desktop-pet:get-mcp-session-status'),
  resetMcpSession: (request) => ipcRenderer.invoke('desktop-pet:reset-mcp-session', request ?? {}),
  listMcpHistory: (request) => ipcRenderer.invoke('desktop-pet:list-mcp-history', request ?? {}),
  clearMcpHistory: (request) => ipcRenderer.invoke('desktop-pet:clear-mcp-history', request ?? {}),
  exportMcpHistory: (request) => ipcRenderer.invoke('desktop-pet:export-mcp-history', request ?? {}),
  setMcpHistoryRetention: (request) => ipcRenderer.invoke('desktop-pet:set-mcp-history-retention', request ?? {}),
  loadMcpConfig: () => ipcRenderer.invoke('desktop-pet:load-mcp-config'),
  saveMcpConfig: (request) => ipcRenderer.invoke('desktop-pet:save-mcp-config', request ?? {}),
  getMcpSoakReadiness: (request) => ipcRenderer.invoke('desktop-pet:get-mcp-soak-readiness', request ?? {}),
  rememberLocalApp: (request) => ipcRenderer.invoke('desktop-pet:remember-local-app', request ?? {}),
  getPathInfo: (request) => ipcRenderer.invoke('desktop-pet:get-path-info', request ?? {}),
  listDirectory: (request) => ipcRenderer.invoke('desktop-pet:list-directory', request ?? {}),
  searchFiles: (request) => ipcRenderer.invoke('desktop-pet:search-files', request ?? {}),
  readTextFile: (request) => ipcRenderer.invoke('desktop-pet:read-text-file', request ?? {}),
  readFileDataUrl: (request) => ipcRenderer.invoke('desktop-pet:read-file-data-url', request ?? {}),
  stage2DSequence: (request) => ipcRenderer.invoke('desktop-pet:stage-2d-sequence', request ?? {}),
  stage2DVideo: (request) => ipcRenderer.invoke('desktop-pet:stage-2d-video', request ?? {}),
  choose2DVideoFolder: () => ipcRenderer.invoke('desktop-pet:choose-2d-video-folder'),
  pick2DVideoFromFolder: (request) => ipcRenderer.invoke('desktop-pet:pick-2d-video-from-folder', request ?? {}),
  choose2DVideoLibrary: () => ipcRenderer.invoke('desktop-pet:choose-2d-video-library'),
  inspect2DVideoLibrary: (request) => ipcRenderer.invoke('desktop-pet:inspect-2d-video-library', request ?? {}),
  resolve2DVideoLibraryRoot: (request) => ipcRenderer.invoke('desktop-pet:resolve-2d-video-library-root', request ?? {}),
  pick2DVideoFromLibrary: (request) => ipcRenderer.invoke('desktop-pet:pick-2d-video-from-library', request ?? {}),
  executeFileManagementAction: (request) => ipcRenderer.invoke('desktop-pet:execute-file-management-action', request ?? {}),
  inspectLocalProject: (request) => ipcRenderer.invoke('desktop-pet:inspect-local-project', request ?? {}),
  runLocalProjectAction: (request) => ipcRenderer.invoke('desktop-pet:run-local-project-action', request ?? {}),
  getCursorScreenPoint: () => ipcRenderer.invoke('desktop-pet:get-cursor-screen-point'),
  listLocalVoiceAssets: (options) => ipcRenderer.invoke('desktop-pet:list-local-voice-assets', options ?? {}),
  getLocalVoiceHealth: (settings) => ipcRenderer.invoke('desktop-pet:get-local-voice-health', settings ?? {}),
  warmupLocalVoice: (settings) => ipcRenderer.invoke('desktop-pet:warmup-local-voice', settings ?? {}),
  installLocalVoiceDependencies: (settings) => ipcRenderer.invoke('desktop-pet:install-local-voice-dependencies', settings ?? {}),
  pushRuntimeLog: (scope, message, details) => {
    ipcRenderer.send('desktop-pet:push-runtime-log', scope ?? '运行', message ?? '', details);
  },
  getRuntimeLogs: () => ipcRenderer.invoke('desktop-pet:get-runtime-logs'),
  detectBrowserSearch: (payload) => ipcRenderer.invoke('desktop-pet:detect-browser-search', payload ?? {}),
  browserSearch: (payload) => ipcRenderer.invoke('desktop-pet:browser-search', payload ?? {}),
  controlBrowser: (payload) => ipcRenderer.invoke('desktop-pet:control-browser', payload ?? {}),
  getBrowserTtsHealth: (settings) => ipcRenderer.invoke('desktop-pet:get-browser-tts-health', settings ?? {}),
  startBrowserTtsService: (settings) => ipcRenderer.invoke('desktop-pet:start-browser-tts-service', settings ?? {}),
  installBrowserTtsDependencies: (settings) => ipcRenderer.invoke('desktop-pet:install-browser-tts-dependencies', settings ?? {}),
  listBrowserTtsSpeakers: (settings) => ipcRenderer.invoke('desktop-pet:list-browser-tts-speakers', settings ?? {}),
  getGptSovitsHealth: (settings) => ipcRenderer.invoke('desktop-pet:get-gpt-sovits-health', settings ?? {}),
  startGptSovitsService: (settings) => ipcRenderer.invoke('desktop-pet:start-gpt-sovits-service', settings ?? {}),
  listGptSovitsModels: () => ipcRenderer.invoke('desktop-pet:list-gpt-sovits-models'),
  installGptSovitsRuntime: (settings) => ipcRenderer.invoke('desktop-pet:install-gpt-sovits-runtime', settings ?? {}),
  installStarterVoice: (settings) => ipcRenderer.invoke('desktop-pet:install-starter-voice', settings ?? {}),
  onGptSovitsInstallProgress: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, progress) => callback(progress ?? null);
    ipcRenderer.on('desktop-pet:gpt-sovits-install-progress', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:gpt-sovits-install-progress', listener);
    };
  },
  onRuntimeLog: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, line) => callback(typeof line === 'string' ? line : '');
    ipcRenderer.on('desktop-pet:runtime-log', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:runtime-log', listener);
    };
  },
  onLocalVoiceInstallProgress: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, progress) => callback(progress ?? null);
    ipcRenderer.on('desktop-pet:local-voice-install-progress', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:local-voice-install-progress', listener);
    };
  },
  onBrowserTtsInstallProgress: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, progress) => callback(progress ?? null);
    ipcRenderer.on('desktop-pet:browser-tts-install-progress', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:browser-tts-install-progress', listener);
    };
  },
  synthesizeLocalVoice: (payload) => ipcRenderer.invoke('desktop-pet:synthesize-local-voice', payload ?? {}),
  cancelLocalVoiceSynthesis: () => ipcRenderer.invoke('desktop-pet:cancel-local-voice-synthesis'),
  transcribeLocalVoice: (payload) => ipcRenderer.invoke('desktop-pet:transcribe-local-voice', payload ?? {}),
  pickDesktopCaptureArea: () => ipcRenderer.invoke('desktop-pet:pick-desktop-capture-area'),
  getAreaPickerContext: () => ipcRenderer.invoke('desktop-pet:get-area-picker-context'),
  onAreaPickerContext: (callback) => {
    if (typeof callback !== 'function') {
      return () => {};
    }

    const listener = (_event, context) => callback(context ?? null);
    ipcRenderer.on('desktop-pet:area-picker-context', listener);

    return () => {
      ipcRenderer.removeListener('desktop-pet:area-picker-context', listener);
    };
  },
  submitAreaPickerSelection: (selection) => {
    ipcRenderer.send('desktop-pet:submit-area-picker-selection', selection ?? null);
  },
  cancelAreaPickerSelection: () => {
    ipcRenderer.send('desktop-pet:cancel-area-picker-selection');
  },
  updateActivityRegion: (config) => {
    ipcRenderer.send('desktop-pet:update-activity-region', config ?? {});
  },
});
