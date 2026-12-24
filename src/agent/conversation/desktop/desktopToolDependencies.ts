import { desktopPetShellRuntime } from '../../../desktopShellRuntime';
import type { PetConfig } from '../../../types';
import { resolveVisionModelSettings } from '../../../visionModelSettings';
import { executeDesktopInputWithFocusRetry } from '../../desktopTools/desktopInputFocusRetry';
import { executeLoopAction } from '../../loop/loopExecutor';
import { lookAtLoopWindow } from '../../loop/loopVision';
import { observeLoopScreen, observeLoopWindowElements, observeLoopWindows } from '../../loop/observationTiers';
import { noteOwnInput, waitForUserToPause } from '../../loop/userInputYield';
import type { GoalCheckReaders } from '../conversationGoalCheck';
import type { DesktopToolDependencies } from './desktopToolTypes';

/** The real computer (tests replace these one by one). */
export function defaultDependencies(settings: PetConfig['settings']): DesktopToolDependencies {
  const vision = resolveVisionModelSettings(settings);
  return {
    closeWindow: async (window) => {
      const result = (await desktopPetShellRuntime.closeWindow({ hwnd: window.hwnd, pid: window.pid ?? undefined }) ?? {}) as { closed?: unknown; error?: unknown; reason?: unknown };
      return result.closed ? null : String(result.error ?? result.reason ?? '没有关掉');
    },
    executeLoop: executeLoopAction,
    focusWindow: async (window) => {
      if (!(window.hwnd > 0)) return;
      try {
        await desktopPetShellRuntime.focusWindow({ hwnd: window.hwnd, pid: window.pid ?? undefined } as never);
      } catch {
        // The input guard reports it if the window did not come forward.
      }
      await new Promise((resolve) => { globalThis.setTimeout(resolve, 250); });
    },
    input: async (request) => {
      // The real mouse / keyboard: wait while the user is using them (userInputYield.ts).
      await waitForUserToPause();
      noteOwnInput();
      // Her own key presses (an Esc among them) must not count as the user's double-Esc stop.
      if (/key|type|text/iu.test(String(request.action ?? ''))) void window.desktopPetShell?.muteActionStopWatch?.(800);
      const result = (await executeDesktopInputWithFocusRetry(request) ?? {}) as { error?: unknown; ok?: unknown; reason?: unknown };
      noteOwnInput();
      return result.ok === false ? String(result.error ?? result.reason ?? '输入执行失败') : null;
    },
    look: !vision.disabled && vision.mode === 'dedicated-vision-model'
      ? (observation, question) => lookAtLoopWindow({ observation, question, settings })
      : null,
    openUrl: async (url) => {
      const result = (await desktopPetShellRuntime.openResource({ resourceType: 'url', url }) ?? {}) as { error?: unknown; ok?: unknown };
      return result.ok === false ? String(result.error ?? '打开失败') : null;
    },
    observeElements: observeLoopWindowElements,
    observeScreen: observeLoopScreen,
    observeWindows: observeLoopWindows,
    sleep: (ms) => new Promise((resolve) => { globalThis.setTimeout(resolve, ms); }),
    showMarker: settings.lifeCompanion?.actionMarkerEnabled === false ? null : async (point, label) => {
      try {
        await window.desktopPetShell?.showActionMarker?.({ label, x: point.x, y: point.y });
      } catch {
        // No marker this time; the click itself goes ahead.
      }
    },
    goalReaders: {
      listBrowserPages: async () => {
        try {
          const result = (await desktopPetShellRuntime.controlBrowser({ action: 'list_tabs', settings }) ?? {}) as { ok?: boolean; pages?: Array<{ title?: string; type?: string; url?: string }> };
          if (!result.ok || !Array.isArray(result.pages)) return null;
          return result.pages.filter((page) => !page.type || page.type === 'page').map((page) => ({ title: page.title ?? '', url: page.url ?? '' }));
        } catch {
          return null;
        }
      },
      listDisplays: async () => {
        const displays = await (typeof window === 'undefined' ? undefined : window.desktopPetShell?.listDisplays?.());
        return Array.isArray(displays) ? displays as Awaited<ReturnType<GoalCheckReaders['listDisplays']>> : [];
      },
      readFile: async (path) => {
        const read = (await desktopPetShellRuntime.readTextFile({ maxBytes: 200_000, path }) ?? {}) as { content?: string; ok?: boolean; text?: string };
        if (read.ok) return { ok: true, text: read.text ?? read.content ?? '' };
        const info = (await desktopPetShellRuntime.getPathInfo({ path }) ?? {}) as { exists?: boolean };
        return { exists: Boolean(info.exists), ok: false };
      },
    },
  };
}
