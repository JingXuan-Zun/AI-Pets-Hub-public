import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { pushFrontendRuntimeLog } from '../frontendRuntimeLogger';
import type { PetConfig, PetConfigUpdateHandler } from '../types';
import { approveNeuralMemoryProposal } from './neuralMemoryProposalApproval';
import { listNeuralMemoryProposals } from './neuralMemoryProposalConfig';
import type { NeuralMemoryProposal } from './neuralMemoryProposalTypes';

// "自动记住" (2026-12-03, user): approving every memory by hand was too much — many are small and
// passing, and the memory check-up and the deletion strip clean up what turns out unimportant. So
// by default a memory she proposes is remembered at once, exactly as if 记住 had been clicked:
// new memories, rewrites of an old one (its old wording stays in the history) and "关于你". Growths
// (her own preferences and habits) still wait for the user's word. Switched off in the chat window's
// memory page or by telling her ("以后记忆先问我").

/** On unless the user switched it off (older configs have no value: on). */
export function isAutoRememberOn(config: PetConfig) {
  return config.settings.memoryAutoRemember !== false;
}

/**
 * Proposals remembered without asking: everything but a growth, and but something from the web
 * that stayed unclear after three checks (12-08, user: what she learns online is kept at once and
 * reported daily; contested things are checked first, and the unclear ones are the user's call).
 */
export function isAutoRememberable(proposal: NeuralMemoryProposal) {
  return !proposal.growth && proposal.origin?.checked !== 'unclear';
}

/**
 * Tries before a proposal is left to the user. A failure is usually the graph being written at
 * the same moment (12-03: the living brain updates it after every reply, exactly when proposals
 * arrive), so it is tried again a little later instead of giving up at once.
 */
export const AUTO_REMEMBER_ATTEMPTS = 4;
const RETRY_DELAYS_MS = [1500, 4000, 10000];

export function useAutoRememberProposals(options: {
  config: PetConfig;
  configRef: MutableRefObject<PetConfig>;
  onUpdateConfig: PetConfigUpdateHandler;
}) {
  const { config, configRef, onUpdateConfig } = options;
  const attempts = useRef(new Map<string, number>());
  const running = useRef(false);
  // Bumped to look again: after a run (proposals that came in meanwhile) or for a retry.
  const [wake, setWake] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (retryTimer.current) clearTimeout(retryTimer.current); }, []);

  useEffect(() => {
    if (running.current || !isAutoRememberOn(config)) return;
    const eligible = (from: PetConfig) => listNeuralMemoryProposals(from)
      .filter((proposal) => isAutoRememberable(proposal) && (attempts.current.get(proposal.id) ?? 0) < AUTO_REMEMBER_ATTEMPTS);
    const waiting = eligible(config);
    if (!waiting.length) return;
    running.current = true;
    void (async () => {
      let failedTry = 0;
      try {
        // One after another, each on the newest config (an earlier one may have changed it).
        for (const proposal of waiting) {
          if (!isAutoRememberOn(configRef.current)) break;
          if (!listNeuralMemoryProposals(configRef.current).some((item) => item.id === proposal.id)) continue;
          const tried = (attempts.current.get(proposal.id) ?? 0) + 1;
          attempts.current.set(proposal.id, tried);
          const outcome = await approveNeuralMemoryProposal(configRef.current, proposal, proposal.content, { by: 'auto', latest: () => configRef.current });
          if (outcome.ok) {
            onUpdateConfig(outcome.config, { persist: true });
            // The new config is not in configRef until the next render: the next proposal must build on it.
            configRef.current = outcome.config;
            pushFrontendRuntimeLog('角色记忆提议', '自动记住了一条', { kind: proposal.scope === 'shared' ? 'shared' : proposal.replacesNodeId ? 'rewrite' : 'new', petId: proposal.roleId, tries: tried });
          } else if (tried < AUTO_REMEMBER_ATTEMPTS) {
            failedTry = Math.max(failedTry, tried);
            pushFrontendRuntimeLog('角色记忆提议', '自动记住这次没成功，稍后再试', { petId: proposal.roleId, reason: outcome.message, tries: tried });
          } else {
            // Left on the list for the user.
            pushFrontendRuntimeLog('角色记忆提议', '自动记住试了几次都没成功，留给你决定', { petId: proposal.roleId, reason: outcome.message, tries: tried });
          }
        }
      } finally {
        running.current = false;
        if (failedTry) {
          if (retryTimer.current) clearTimeout(retryTimer.current);
          retryTimer.current = setTimeout(() => setWake((value) => value + 1), RETRY_DELAYS_MS[Math.min(failedTry, RETRY_DELAYS_MS.length) - 1]);
        } else if (eligible(configRef.current).some((proposal) => !attempts.current.has(proposal.id))) {
          // Came in while this run was busy (its config change was skipped above).
          setWake((value) => value + 1);
        }
      }
    })();
  }, [config, configRef, onUpdateConfig, wake]);
}
