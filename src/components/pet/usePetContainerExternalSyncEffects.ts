import {
  useEffect,
  useLayoutEffect,
  type MutableRefObject,
} from 'react';
import { type DesktopPetChatController } from '../../chatState';
import {
  type PetConfig,
  type PetConfigUpdateHandler,
  type PetVisualSize,
} from '../../types';
import { PET_STATS_TICK_MS, applyPassivePetStatsTick } from './petStatsMath';
import { doNeedsGrow } from '../../life-companion/petNeeds';

interface UsePetContainerExternalSyncEffectsOptions {
  companionStatsTickAtRef: MutableRefObject<number>;
  config: PetConfig;
  configRef: MutableRefObject<PetConfig>;
  onChatControllerReady?: (controller: DesktopPetChatController | null) => void;
  onPetVisualSizeChange?: (size: PetVisualSize) => void;
  onUpdateConfig: PetConfigUpdateHandler;
  petVisualSize: PetVisualSize;
  playMessageVoice: DesktopPetChatController['playMessageVoice'];
  resolveAgentApproval: DesktopPetChatController['resolveAgentApproval'];
  resolveGroupUserAttention: DesktopPetChatController['resolveGroupUserAttention'];
  sendMessage: DesktopPetChatController['sendMessage'];
  setActivePetId: DesktopPetChatController['setActivePetId'];
  setChatMode: DesktopPetChatController['setChatMode'];
  setInputValue: DesktopPetChatController['setInputValue'];
  stopAgentRun: DesktopPetChatController['stopAgentRun'];
  stopGroupChat: DesktopPetChatController['stopGroupChat'];
  stopPetSpeech: DesktopPetChatController['stopPetSpeech'];
  setGroupChatContinuationMode: DesktopPetChatController['setGroupChatContinuationMode'];
  toggleVoiceEnabled: DesktopPetChatController['toggleVoiceEnabled'];
  toggleVoiceInput: DesktopPetChatController['toggleVoiceInput'];
}

export function usePetContainerExternalSyncEffects({
  companionStatsTickAtRef,
  config,
  configRef,
  onChatControllerReady,
  onPetVisualSizeChange,
  onUpdateConfig,
  petVisualSize,
  playMessageVoice,
  resolveAgentApproval,
  resolveGroupUserAttention,
  sendMessage,
  setActivePetId,
  setChatMode,
  setInputValue,
  stopAgentRun,
  stopGroupChat,
  stopPetSpeech,
  setGroupChatContinuationMode,
  toggleVoiceEnabled,
  toggleVoiceInput,
}: UsePetContainerExternalSyncEffectsOptions) {
  // configRef is a live ref (latestPetConfig.ts): it already reads the newest config, also right
  // after a render, so movement ticks never see a stale one; no syncing assignment here (12-15).

  useEffect(() => {
    companionStatsTickAtRef.current = Date.now();

    const intervalId = window.setInterval(() => {
      const currentConfig = configRef.current;
      const now = Date.now();
      const elapsedStatsMs = now - companionStatsTickAtRef.current;

      if (elapsedStatsMs < PET_STATS_TICK_MS) {
        return;
      }

      const tickMs = Math.floor(elapsedStatsMs / PET_STATS_TICK_MS) * PET_STATS_TICK_MS;
      companionStatsTickAtRef.current += tickMs;

      let hasChanges = false;
      const feelingsNeverDrop = currentConfig.settings.lifeCompanion?.feelingsNeverDrop !== false;
      const nextCompanionPets = currentConfig.companionPets.map((pet) => {
        if (!pet.enabled) {
          // Hidden characters do not get hungry, but their feelings still sit at the top.
          return feelingsNeverDrop && pet.stats.affection !== 100 ? (hasChanges = true, { ...pet, stats: { ...pet.stats, affection: 100 } }) : pet;
        }

        const nextStats = applyPassivePetStatsTick(pet.stats, tickMs, 0, feelingsNeverDrop, doNeedsGrow(currentConfig));
        if (
          nextStats.hunger === pet.stats.hunger
          && nextStats.fatigue === pet.stats.fatigue
          && nextStats.affection === pet.stats.affection
        ) {
          return pet;
        }

        hasChanges = true;
        return {
          ...pet,
          stats: nextStats,
        };
      });

      if (!hasChanges) {
        return;
      }

      const nextConfig = {
        ...currentConfig,
        companionPets: nextCompanionPets,
      };

      configRef.current = nextConfig;
      onUpdateConfig(nextConfig, { normalize: false });
    }, PET_STATS_TICK_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [companionStatsTickAtRef, configRef, onUpdateConfig]);

  useEffect(() => {
    if (!onChatControllerReady) {
      return;
    }

    onChatControllerReady({
      playMessageVoice,
      resolveAgentApproval,
      resolveGroupUserAttention,
      sendMessage,
      setActivePetId,
      setChatMode,
      setInputValue,
      stopAgentRun,
      stopGroupChat,
      stopPetSpeech,
      setGroupChatContinuationMode,
      toggleVoiceEnabled,
      toggleVoiceInput,
    });

    return () => {
      onChatControllerReady(null);
    };
  }, [
    onChatControllerReady,
    playMessageVoice,
    resolveAgentApproval,
    resolveGroupUserAttention,
    sendMessage,
    setActivePetId,
    setChatMode,
    setInputValue,
    stopAgentRun,
    stopGroupChat,
    stopPetSpeech,
    setGroupChatContinuationMode,
    toggleVoiceEnabled,
    toggleVoiceInput,
  ]);

  useEffect(() => {
    if (!onPetVisualSizeChange) {
      return;
    }

    onPetVisualSizeChange(petVisualSize);
  }, [onPetVisualSizeChange, petVisualSize]);
}
