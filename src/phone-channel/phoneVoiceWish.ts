/** When replies also go as a voice message: 'mirror' = when you sent voice or asked for it. */
export type PhoneVoiceReplyMode = 'mirror' | 'always' | 'off';

// "发语音给我" / "想听你的声音" / "用语音回我": the user asks for this reply as a voice message.
const VOICE_REQUEST_PATTERN = /(?:发|来|用|回|给我|录)[^，。！？\s]{0,4}(?:语音|声音)|(?:语音|声音)[^，。！？\s]{0,3}(?:回|发|说|讲)|说给我听|讲给我听|念给我听|想听你|听听你/u;

export function asksForVoiceReply(text: string) {
  return VOICE_REQUEST_PATTERN.test(text);
}

/** Whether replies to this phone message also go as voice. */
export function wantsVoiceReply(mode: PhoneVoiceReplyMode, sentVoice: boolean, text: string) {
  if (mode === 'off') return false;
  return mode === 'always' || sentVoice || asksForVoiceReply(text);
}
