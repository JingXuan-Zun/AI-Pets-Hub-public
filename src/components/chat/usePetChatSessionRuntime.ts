import { useEffect, useRef } from 'react';
import { useLiveConfigRef } from '../../latestPetConfig';
import { desktopPetChatStore } from '../../chatStore';
import { type PetConfig } from '../../types';
import { type VoiceInputSession } from '../../voice/types';
import { resolveActiveChatPetId } from './multiPetChat';
import { ActiveGroupRuntimeRef } from './group/runtime/activeGroupRuntimeRef';

interface UsePetChatSessionRuntimeOptions {
  config: PetConfig;
}

export function usePetChatSessionRuntime({
  config,
}: UsePetChatSessionRuntimeOptions) {
  // Always the newest config: memory upkeep, dreaming and auto-remember build changes on it (12-15).
  const configRef = useLiveConfigRef(config);
  const voiceInputSessionRef = useRef<VoiceInputSession | null>(null);
  const voiceTranscriptRef = useRef('');
  const activeChatRequestTokenRef = useRef(0);
  const groupChatContinuationEnabledRef = useRef(false);
  const activeGroupRuntimeRef = useRef(new ActiveGroupRuntimeRef()).current;

  useEffect(() => {
    const nextActivePetId = resolveActiveChatPetId(
      config,
      desktopPetChatStore.getState().activePetId,
    );

    if (nextActivePetId !== desktopPetChatStore.getState().activePetId) {
      desktopPetChatStore.setActivePetId(nextActivePetId);
    }
  }, [config]);

  useEffect(() => () => {
    voiceInputSessionRef.current?.stop();
    voiceInputSessionRef.current = null;
    activeChatRequestTokenRef.current += 1;
    groupChatContinuationEnabledRef.current = false;
    activeGroupRuntimeRef.cancel();
  }, []);

  return {
    activeChatRequestTokenRef,
    configRef,
    groupChatContinuationEnabledRef,
    activeGroupRuntimeRef,
    voiceInputSessionRef,
    voiceTranscriptRef,
  };
}
