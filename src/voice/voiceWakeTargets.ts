import { getRenderableDesktopPetSlots } from '../multiPetRoster';
import { type PetConfig } from '../types';
import { matchWakePhrase, normalizeWakeText, parseWakePhrases } from './voiceWakeMatcher';

/** petId null = a general wake phrase that wakes whichever character is selected. */
export interface VoiceWakeTarget {
  phrase: string;
  petId: string | null;
}

// Every shown character answers to its own phrases (and to its name); the general
// phrases from the voice settings wake the selected character.
export function buildVoiceWakeTargets(config: PetConfig): VoiceWakeTarget[] {
  const targets: VoiceWakeTarget[] = getRenderableDesktopPetSlots(config).flatMap((slot) => {
    const name = normalizeWakeText(slot.personality.name);
    // Her own name always works too, also when she has other wake words.
    const phrases = new Set([...parseWakePhrases(slot.personality.wakeWords ?? '', slot.personality.name), ...(name.length >= 2 ? [name] : [])]);
    return [...phrases].map((phrase) => ({ phrase, petId: slot.id }));
  });
  parseWakePhrases(config.settings.voiceWakeWords, '').forEach((phrase) => targets.push({ phrase, petId: null }));
  return targets;
}

// Longer phrases win ("高冷小桃" over "小桃"); on a shared phrase the selected character wins.
export function matchVoiceWakeTarget(transcript: string, targets: VoiceWakeTarget[], activePetId: string | null) {
  const rank = (target: VoiceWakeTarget) => (target.petId === null || target.petId === activePetId ? 0 : 1);
  const ordered = [...targets].sort((a, b) => b.phrase.length - a.phrase.length || rank(a) - rank(b));
  // A name heard right beats another character's name that only sounds like it.
  for (const allowMisheard of [false, true]) {
    for (const target of ordered) {
      const match = matchWakePhrase(transcript, [target.phrase], allowMisheard);
      if (!match) continue;
      // Called twice ("小桃，小桃"): the second call is not something she is told.
      let { remainder } = match;
      for (let again = matchWakePhrase(remainder, [target.phrase]); again; again = matchWakePhrase(remainder, [target.phrase])) {
        if (again.remainder.length >= remainder.length) break;
        remainder = again.remainder;
      }
      return { ...match, petId: target.petId, remainder };
    }
  }
  return null;
}
