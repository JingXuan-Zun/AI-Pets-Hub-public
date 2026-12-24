import { useEffect, useState } from 'react';
import { bubbleTimeLeft } from './petBubbleFreshness';

const DEFAULT_PET_BUBBLE_IDLE_HIDE_DELAY_MS = 20_000;

interface TimedPetBubbleMessageOptions {
  activeMessage?: string;
  hideDelayMs?: number;
  isActive?: boolean;
  latestMessage?: string;
  typingMessage?: string;
}

export function useTimedPetBubbleMessage({
  activeMessage = '',
  hideDelayMs = DEFAULT_PET_BUBBLE_IDLE_HIDE_DELAY_MS,
  isActive = false,
  latestMessage = '',
  typingMessage = '\u6B63\u5728\u601D\u8003...',
}: TimedPetBubbleMessageOptions) {
  const trimmedActiveMessage = activeMessage.trim();
  const trimmedLatestMessage = latestMessage.trim();
  const [visibleLatestMessage, setVisibleLatestMessage] = useState(() => (bubbleTimeLeft(trimmedLatestMessage, hideDelayMs) > 0 ? trimmedLatestMessage : ''));

  useEffect(() => {
    setVisibleLatestMessage(bubbleTimeLeft(trimmedLatestMessage, hideDelayMs) > 0 ? trimmedLatestMessage : '');
  }, [hideDelayMs, trimmedLatestMessage]);

  useEffect(() => {
    if (isActive || trimmedActiveMessage || !visibleLatestMessage) {
      return undefined;
    }

    const timeoutId = window.setTimeout(() => {
      setVisibleLatestMessage('');
    }, Math.max(1, bubbleTimeLeft(visibleLatestMessage, hideDelayMs)));

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [hideDelayMs, isActive, trimmedActiveMessage, visibleLatestMessage]);

  if (trimmedActiveMessage) {
    return trimmedActiveMessage;
  }

  if (isActive) {
    return typingMessage;
  }

  return visibleLatestMessage;
}
