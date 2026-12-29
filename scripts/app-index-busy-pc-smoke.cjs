// 12-29: on a busy PC the scan of installed programs ran out of time, and 70 of 375 programs were
// "not found". It has more time now, and a scan that fails keeps what the last one found.
const assert = require('node:assert/strict');
const { REGISTRY_APP_INDEX_TIMEOUT_MS } = require('../electron/appLauncher/appLauncherConstants.cjs');
const { createInstalledAppIndex } = require('../electron/appLauncher/installedAppIndex.cjs');
const { createPackagedAppIndex } = require('../electron/appLauncher/packagedAppIndex.cjs');

(async () => {
  if (process.platform !== 'win32') { console.log('app index busy pc smoke skipped (Windows only)'); return; }
  let answer = async () => JSON.stringify([{ DisplayName: 'Some Program', DisplayIcon: process.execPath, InstallLocation: '' }]);
  const times = [];
  const logs = [];
  const runPowerShellScript = (script, timeout) => { times.push(timeout); return answer(script); };
  const logMessage = (text) => logs.push(text);
  const failing = async () => { throw new Error('PowerShell command timed out'); };

  const { createInstalledProgramRegistryEntries } = createInstalledAppIndex({ logMessage, runPowerShellScript });
  assert.deepEqual((await createInstalledProgramRegistryEntries()).map((item) => item.name), ['Some Program']);
  assert.ok(times[0] >= 5000 && times[0] === REGISTRY_APP_INDEX_TIMEOUT_MS);
  answer = failing;
  assert.deepEqual((await createInstalledProgramRegistryEntries()).map((item) => item.name), ['Some Program'], 'still there after a failed scan');
  assert.equal(logs.length, 1, 'and the failure is written down');
  answer = async () => JSON.stringify([{ DisplayName: 'Other Program', DisplayIcon: process.execPath, InstallLocation: '' }]);
  assert.deepEqual((await createInstalledProgramRegistryEntries()).map((item) => item.name), ['Other Program'], 'a scan that works replaces it: what was removed is gone');

  const fresh = createInstalledAppIndex({ logMessage, runPowerShellScript });
  answer = failing;
  assert.deepEqual(await fresh.createInstalledProgramRegistryEntries(), [], 'nothing known yet: nothing made up');

  answer = async () => JSON.stringify([{ Name: 'Store App', AppID: 'Maker.App_x!App' }]);
  const { createPackagedAppEntries } = createPackagedAppIndex({ logMessage, runPowerShellScript });
  assert.deepEqual((await createPackagedAppEntries()).map((item) => item.name), ['Store App']);
  answer = failing;
  assert.deepEqual((await createPackagedAppEntries()).map((item) => item.name), ['Store App']);
  console.log('app index busy pc smoke ok');
})();
