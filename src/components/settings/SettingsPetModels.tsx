import type { CSSProperties } from 'react';
import { getDesktopPetSlots } from '../../multiPetRoster';
import { describeApiProfile, petApiProfileId, readApiProfiles, setPetApiProfile } from '../../settings/apiProfiles';
import type { PetConfig } from '../../types';

// "每个角色用的模型" (user, 2026-12-08): a character can talk with one of the saved 接口配置 instead
// of the global model. Only what she says uses it; background work (memory, mood) stays global.

type Settings = PetConfig['settings'];

export function SettingsPetModels({ config, noDragRegionStyle, onCommitSettings }: {
  config: PetConfig;
  noDragRegionStyle?: CSSProperties;
  onCommitSettings: (patch: (saved: Settings) => Partial<Settings>) => void;
}) {
  const profiles = readApiProfiles(config.settings);
  const slots = getDesktopPetSlots(config).filter((slot) => slot.personality.name.trim());
  if (!slots.length) return null;
  return (
    <div data-pet-models className="space-y-2 rounded-xl border border-border bg-background/40 p-3">
      <div>
        <p className="text-xs font-bold">每个角色用的模型</p>
        <p className="text-2xs text-muted-foreground">
          {profiles.length
            ? '选一套存好的接口配置，她说的话（聊天、做任务、主动找你、开机问候）就用它；记忆整理、心情这些后台小事仍用上面的全局模型。'
            : '先在上面把模型存成“接口配置”，这里就能给每个角色单独选。'}
        </p>
      </div>
      {profiles.length ? slots.map((slot) => {
        const chosen = petApiProfileId(config.settings, slot.id);
        const missing = Boolean(chosen && !profiles.some((profile) => profile.id === chosen));
        return (
          <label key={slot.id} className="flex items-center justify-between gap-3 text-xs">
            <span className="truncate">{slot.personality.name}</span>
            <select
              data-pet-model={slot.id}
              value={missing ? '' : chosen ?? ''}
              onChange={(event) => onCommitSettings((saved) => setPetApiProfile(saved, slot.id, event.target.value || null))}
              className="h-8 max-w-[60%] rounded-lg border border-border bg-background px-2 text-xs"
              style={noDragRegionStyle}
            >
              <option value="">跟随全局模型</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>{profile.name}（{describeApiProfile(profile)}）</option>
              ))}
            </select>
          </label>
        );
      }) : null}
    </div>
  );
}
