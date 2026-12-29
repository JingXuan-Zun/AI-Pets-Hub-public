// 12-29 (user): a switch "开启就是饥饿和疲劳值自动增加 关闭就是不动", for weeks with no time to feed anyone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyPassivePetStatsTick, applyFoodConsumedStats } from '../src/components/pet/petStatsMath';
import { SettingsPetStatsPanel } from '../src/components/settings/SettingsPetStatsPanel';
import { DEFAULT_CONFIG } from '../src/constants';
import { applyLifeCompanionPassiveGrowthTick } from '../src/life-companion/lifeCompanionGrowthController';
import { careForAllPets, doNeedsGrow, withNeedsGrowing } from '../src/life-companion/petNeeds';
import { getDesktopPetSlots } from '../src/multiPetRoster';
import { normalizePetConfig } from '../src/petConfigNormalization';

const HOUR = 60 * 60 * 1000;
const stats = { affection: 100, fatigue: 40, hunger: 22 };

// --- on: as before; off: nothing moves, however long, also not by being hungry for long
const on = applyPassivePetStatsTick(stats, HOUR, 0, true);
assert.ok(on.hunger > stats.hunger && on.fatigue > stats.fatigue);
assert.deepEqual(applyPassivePetStatsTick(stats, HOUR, 0, true, true), on, 'on is the default');
assert.equal(applyPassivePetStatsTick(stats, 10 * HOUR, HOUR, true, false), stats, 'the very same: no new state every five seconds');
const starving = { affection: 60, fatigue: 90, hunger: 95 };
assert.deepEqual(applyLifeCompanionPassiveGrowthTick({ feelingsNeverDrop: false, hungryDurationMs: HOUR, needsGrow: false, stats: starving }).nextStats, starving, 'no penalty either');
assert.deepEqual(applyLifeCompanionPassiveGrowthTick({ feelingsNeverDrop: true, needsGrow: false, stats: starving }).nextStats, { ...starving, affection: 100 }, 'feelings that only grow still sit at the top');
assert.ok(applyFoodConsumedStats(starving).hunger < starving.hunger, 'feeding still works');

// --- one switch for all characters, saved with the settings
const config = normalizePetConfig({ ...DEFAULT_CONFIG, stats: { affection: 80, fatigue: 100, hunger: 70 } });
assert.equal(doNeedsGrow(config), true);
const off = normalizePetConfig(withNeedsGrowing(config, false));
assert.equal(doNeedsGrow(off), false);
assert.deepEqual({ ...off.settings.lifeCompanion, hungerEnabled: true }, config.settings.lifeCompanion, 'nothing else changes');
assert.equal(doNeedsGrow(withNeedsGrowing(off, true)), true);
const cared = getDesktopPetSlots(careForAllPets(off));
assert.equal(cared.length, getDesktopPetSlots(off).length);
for (const slot of cared) assert.deepEqual([slot.stats.hunger, slot.stats.fatigue], [0, 0], slot.id);
assert.equal(cared[0].stats.affection, off.stats.affection, 'only hunger and tiredness');

// --- the panel
const panel = (needsGrow: boolean, someoneNeedsCare: boolean) => renderToStaticMarkup(createElement(SettingsPetStatsPanel, { needsGrow, onCareForAll: () => undefined, onSetNeedsGrow: () => undefined, onUpdateStat: () => undefined, someoneNeedsCare, stats }));
assert.match(panel(true, true), /aria-checked="true"[^>]*aria-label="会饿会累"|aria-label="会饿会累"[^>]*aria-checked="true"/u);
assert.doesNotMatch(panel(true, true), /data-care-for-all/u, 'only when they stand still');
assert.match(panel(false, true), /aria-checked="false"[\s\S]*让她们都吃饱歇好/u);
assert.doesNotMatch(panel(false, false), /data-care-for-all/u, 'nobody needs anything');

// --- both clocks ask it: the main character's and the others'
assert.match(fs.readFileSync('src/hooks/usePassivePetStatsTicker.ts', 'utf8'), /if \(!doNeedsGrow\(prev\)\)/u);
assert.match(fs.readFileSync('src/components/pet/usePetContainerExternalSyncEffects.ts', 'utf8'), /feelingsNeverDrop, doNeedsGrow\(currentConfig\)\)/u);
console.log('pet needs switch smoke ok');
