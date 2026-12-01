import { PROACTIVE_LIMITS } from '../../character-cognition/proactiveSpeechRules';
import { useProactiveSpeechSnapshot } from '../../character-cognition/proactiveSpeechStore';
import { wakesToday } from '../../character-cognition/selfWakeRules';
import { useSelfWakeMap } from '../../character-cognition/selfWakeStore';
import { getDesktopPetSlots } from '../../multiPetRoster';
import type { PetConfig } from '../../types';
import {
  lifeCompanionRuntimeOverrideStore,
  useLifeCompanionRuntimeOverride,
} from '../../life-companion/lifeCompanionRuntimeOverride';

// Under the 主动找你聊天 switch: how often they spoke today, who said what and why, and why
// nobody is speaking right now; when each one wakes next (she sets it herself) and her notebook.

function formatTime(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function SettingsProactiveSpeechStatus(props: { config: PetConfig }) {
  const wakeMap = useSelfWakeMap();
  const now = Date.now();
  const wakers = getDesktopPetSlots(props.config)
    .filter((slot) => slot.enabled && wakeMap[slot.id])
    .map((slot) => ({ name: slot.personality.name, roleId: slot.id, state: wakeMap[slot.id] }));
  const snapshot = useProactiveSpeechSnapshot();
  const override = useLifeCompanionRuntimeOverride();
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const today = snapshot.log.filter((entry) => entry.at >= dayStart.getTime());
  const recent = [...snapshot.log].sort((left, right) => right.at - left.at).slice(0, 3);

  return (
    <div className="space-y-2 rounded-sm border border-border/70 bg-background/40 p-2 text-2xs leading-5 text-muted-foreground">
      <div className="flex items-center justify-between gap-2">
        <span>今天主动说了 <span className="font-semibold text-primary">{today.length}</span> / {PROACTIVE_LIMITS.perDay} 次</span>
        <button
          type="button"
          className="rounded-sm border border-border px-2 py-0.5 text-2xs hover:bg-secondary"
          onClick={() => lifeCompanionRuntimeOverrideStore.setManualSuspended(!override.manualSuspended)}
        >
          {override.manualSuspended ? '继续' : '先暂停（到下次启动）'}
        </button>
      </div>
      {override.manualSuspended
        ? <div className="text-amber-500">已暂停，到下次启动前都不会主动开口。</div>
        : snapshot.waitingReason ? <div>现在没开口：{snapshot.waitingReason}</div> : null}
      {recent.length ? (
        <div className="space-y-1">
          {recent.map((entry) => (
            <div key={`${entry.roleId}-${entry.at}`} className="truncate">
              {formatTime(entry.at)} {entry.name}{entry.kind === 'welcome-back' ? '（你回来时）' : entry.kind === 'self-wake' ? '（醒来时）' : ''}：因为惦记“{entry.concernText}”
            </div>
          ))}
        </div>
      ) : <div>还没有人主动说过话。</div>}
      {wakers.length ? (
        <div className="space-y-1 border-t border-border/60 pt-2">
          <div className="text-foreground/80">她们自己的作息（每次醒来自己决定说话、不说，还是写小本子，再定下次几点醒）</div>
          {wakers.map(({ name, roleId, state }) => (
            <details key={roleId}>
              <summary className="cursor-pointer truncate">
                {name}：下次 {formatTime(state.nextWakeAt)} 醒 · 今天醒了 {wakesToday(state, now)} 次{state.notebook.length ? ` · 小本子 ${state.notebook.length} 条` : ''}
              </summary>
              {state.notebook.length ? (
                <div className="mt-1 space-y-0.5 pl-3">
                  {[...state.notebook].reverse().slice(0, 8).map((entry) => (
                    <div key={entry.at}>{new Date(entry.at).toLocaleDateString([], { day: 'numeric', month: 'numeric' })} {formatTime(entry.at)}：{entry.text}</div>
                  ))}
                </div>
              ) : <div className="mt-1 pl-3">小本子上还没写东西。</div>}
            </details>
          ))}
        </div>
      ) : null}
    </div>
  );
}
