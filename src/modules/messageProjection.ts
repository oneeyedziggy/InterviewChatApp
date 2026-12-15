import type { Message } from '../types/types';
import type { DisplayMessage } from './contract';

export const displayMessageId = (message: Message): string =>
  message.id ||
  `legacy:${message.roomId}:${message.timestamp}:${message.userId}`;

export const projectDisplayMessages = (
  messages: readonly Message[],
  roomId: string,
  viewerId: string,
  canView: (message: Message) => boolean,
): readonly DisplayMessage[] =>
  messages
    .filter(
      (message) =>
        message.roomId === roomId &&
        canView(message) &&
        (!message.visibleTo?.length || message.visibleTo.includes(viewerId)),
    )
    .map((message) =>
      Object.freeze({
        id: displayMessageId(message),
        authorId: message.userId,
        sentAt: message.timestamp,
        text: message.keyTransferEncryptedPackage
          ? '[Account transfer]'
          : message.content,
      }),
    );

export const selectDisplayMessages = (
  requestedIds: readonly string[],
  authorizedMessages: readonly Message[],
  projectedMessages: readonly DisplayMessage[],
): Message[] => {
  const allowed = new Set(projectedMessages.map((message) => message.id));
  if (requestedIds.some((id) => !allowed.has(id)))
    throw new Error('Unauthorized message reference');
  const selected = new Set(requestedIds);
  return authorizedMessages.filter((message) =>
    selected.has(displayMessageId(message)),
  );
};
