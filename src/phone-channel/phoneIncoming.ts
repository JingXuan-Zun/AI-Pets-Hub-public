import { createChatImageAttachmentsFromFiles, MAX_CHAT_IMAGE_ATTACHMENTS } from '../components/chat/chatImageAttachmentUtils';

// What QQ and WeChat do the same way with a message that comes in.

/** Said when handling a message broke down; the reason is in the log. */
export const PHONE_MESSAGE_FAILED = '刚才没处理好这条消息，再发一次试试？';

/** How many pictures of one message are looked at. */
export const MAX_PHONE_PICTURES = MAX_CHAT_IMAGE_ATTACHMENTS;

/** Pictures from the phone become image attachments, as if dropped into the chat window. */
export async function phonePicturesToAttachments(dataUrls: string[], channel: string) {
  const files: File[] = [];
  for (const dataUrl of dataUrls.slice(0, MAX_PHONE_PICTURES)) {
    const blob = await (await fetch(dataUrl)).blob();
    files.push(new File([blob], `${channel}-${files.length + 1}.${blob.type.split('/')[1] ?? 'jpg'}`, { type: blob.type }));
  }
  return createChatImageAttachmentsFromFiles(files);
}
