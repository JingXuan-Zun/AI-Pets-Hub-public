import { activeChatSessionId } from '../../chat-sessions/chatSessions';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PRIMARY_DESKTOP_PET_SLOT_ID } from '../../multiPetRoster';
import { PetChatConversationActivityStates } from './PetChatConversationActivityStates';
import { PetChatConversationMessageBubble } from './PetChatConversationMessageBubble';
import { buildConversationEmptyState, filterConversationMessages } from './petChatConversationMessageUtils';
import { resolveChatAvatarDisplaySize, resolveChatPetAvatarUrl } from './chatAppearanceUtils';
import type { PetChatConversationMessagesProps } from './petChatConversationMessageTypes';
import { StoryTurnContentCard } from './story/StoryTurnContentCard';

type ConversationMessage = PetChatConversationMessagesProps['messages'][number];

/** 「正在输入」气泡旁显示的角色头像；聊天外观关闭头像时不显示。 */
function resolveTypingAvatar(conversation: PetChatConversationMessagesProps) {
  if (!conversation.config.settings.chatAvatarsEnabled) return null;
  const typingPetName = conversation.typingPetName?.trim() || conversation.activePetName;
  const typingPetId = conversation.petOptions.find((option) => option.name === typingPetName)?.id ?? conversation.activePetId;
  return {
    url: resolveChatPetAvatarUrl(conversation.config, typingPetId),
    fallbackText: typingPetName,
    size: resolveChatAvatarDisplaySize(conversation.config),
  };
}

function findLatestStoryNarrationIndex(messages: ConversationMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].storyMessageKind === 'narration') return index;
  }
  return -1;
}

function resolveModelMessagePetId(message: ConversationMessage) {
  if (message.storyMessageKind === 'narration') return null;
  return message.role === 'model'
    ? message.petId ?? PRIMARY_DESKTOP_PET_SLOT_ID
    : null;
}

export function buildMessageKey(message: ConversationMessage, index: number) {
  return message.id ?? `${message.role}-${index}-${message.text}`;
}

export function resolveSpeakingMessageIndex(
  messages: ConversationMessage[],
  speakingPetId: string | null,
  manualPlaybackKey: string | null,
) {
  if (manualPlaybackKey) {
    const manualIndex = messages.findIndex((message, index) => buildMessageKey(message, index) === manualPlaybackKey);
    if (manualIndex >= 0) return manualIndex;
  }
  if (!speakingPetId) return -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (resolveModelMessagePetId(messages[index]) === speakingPetId) return index;
  }
  return -1;
}

interface ConversationMessageRowProps {
  conversation: PetChatConversationMessagesProps;
  index: number;
  message: ConversationMessage;
  onPlayMessageVoice?: PetChatConversationMessagesProps['onPlayMessageVoice'];
  showsLatestStoryTurn: boolean;
  speakingMessageIndex: number;
}

function ConversationMessageRow(props: ConversationMessageRowProps) {
  const { conversation, index, message, onPlayMessageVoice, showsLatestStoryTurn, speakingMessageIndex } = props;
  const messageKey = buildMessageKey(message, index);
  const storySession = showsLatestStoryTurn ? conversation.storySession : null;
  if (storySession) {
    return (
      <StoryTurnContentCard
        conversation={conversation}
        message={message}
        messageKey={messageKey}
        session={storySession}
        showVoiceOutputStatus={index === speakingMessageIndex}
      />
    );
  }
  return (
    <PetChatConversationMessageBubble
      chatBracketOuterTextColor={conversation.chatBracketOuterTextColor}
      config={conversation.config}
      message={message}
      messageKey={messageKey}
      onPlayMessageVoice={onPlayMessageVoice}
      onResolveAgentApproval={conversation.onResolveAgentApproval}
      onSaveMessageToMemory={conversation.onSaveMessageToMemory}
      onBranchFromMessage={conversation.chatMode === 'single' ? conversation.onBranchFromMessage : undefined}
      onSendMessage={conversation.onSendMessage}
      onStopAgentRun={conversation.onStopAgentRun}
      showVoiceOutputStatus={index === speakingMessageIndex}
    />
  );
}

// A manually replayed message keeps the "playing" badge instead of the speaking pet's latest message,
// until that playback ends (speaking true→false) or a new message arrives and its reply voice takes over.
function useManualPlaybackTarget(isSpeaking: boolean, messageCount: number) {
  const [manualPlaybackKey, setManualPlaybackKey] = useState<string | null>(null);
  const wasSpeakingRef = useRef(isSpeaking);
  const messageCountRef = useRef(messageCount);

  useEffect(() => {
    if (wasSpeakingRef.current && !isSpeaking) setManualPlaybackKey(null);
    wasSpeakingRef.current = isSpeaking;
  }, [isSpeaking]);

  useEffect(() => {
    if (messageCount > messageCountRef.current) setManualPlaybackKey(null);
    messageCountRef.current = messageCount;
  }, [messageCount]);

  const trackManualPlayback = useCallback((messageKey: string) => setManualPlaybackKey(messageKey), []);
  return { manualPlaybackKey, trackManualPlayback };
}

type PlayMessageVoice = NonNullable<PetChatConversationMessagesProps['onPlayMessageVoice']>;

/** One play handler per message, kept between renders so the memoized bubbles don't redraw. */
function useStablePlayHandlers(base: PetChatConversationMessagesProps['onPlayMessageVoice'], track: (messageKey: string) => void) {
  const handlersRef = useRef(new Map<string, PlayMessageVoice>());
  const baseRef = useRef(base);
  if (baseRef.current !== base) {
    baseRef.current = base;
    handlersRef.current = new Map();
  }
  return (messageKey: string): PlayMessageVoice | undefined => {
    if (!base) return undefined;
    let handler = handlersRef.current.get(messageKey);
    if (!handler) {
      handler = (text) => {
        track(messageKey);
        return base(text);
      };
      handlersRef.current.set(messageKey, handler);
    }
    return handler;
  };
}

interface PetChatConversationMessageFeedProps {
  conversation: PetChatConversationMessagesProps;
}

export function PetChatConversationMessageFeed({ conversation }: PetChatConversationMessageFeedProps) {
  const visibleMessages = filterConversationMessages(conversation.messages, conversation.chatMode, conversation.activePetId, activeChatSessionId(conversation.config, conversation.activePetId));
  const emptyState = buildConversationEmptyState(conversation.greeting, conversation.chatMode, conversation.petOptions.length);
  const { manualPlaybackKey, trackManualPlayback } = useManualPlaybackTarget(
    conversation.isSpeaking,
    visibleMessages.length,
  );
  const speakingMessageIndex = conversation.isSpeaking
    ? resolveSpeakingMessageIndex(visibleMessages, conversation.speakingPetId, manualPlaybackKey)
    : -1;
  const playMessageVoice = useStablePlayHandlers(conversation.onPlayMessageVoice, trackManualPlayback);
  const storySession = conversation.chatMode === 'story' && !conversation.isTyping
    ? conversation.storySession : null;
  const narrationIndex = storySession ? findLatestStoryNarrationIndex(visibleMessages) : -1;
  return (
    <div className="space-y-4 px-5 pb-5 pt-5">
      {visibleMessages.length === 0 && emptyState ? (
        <div className="flex justify-center py-8">
          <div className="glass-card max-w-xl rounded-full px-4 py-2 text-center text-xs leading-relaxed text-sky-800">
            {emptyState}
          </div>
        </div>
      ) : null}
      {visibleMessages.map((message, index) => (
        <ConversationMessageRow
          conversation={conversation}
          index={index}
          key={buildMessageKey(message, index)}
          message={message}
          onPlayMessageVoice={playMessageVoice(buildMessageKey(message, index))}
          showsLatestStoryTurn={Boolean(storySession && index === narrationIndex)}
          speakingMessageIndex={speakingMessageIndex}
        />
      ))}
      <PetChatConversationActivityStates
        activePetName={conversation.activePetName}
        typingAvatar={resolveTypingAvatar(conversation)}
        isListening={conversation.isListening}
        isTyping={conversation.isTyping}
        showStatusMessage={conversation.showStatusMessage}
        statusMessage={conversation.statusMessage}
        typingPetName={conversation.typingPetName}
      />
    </div>
  );
}
