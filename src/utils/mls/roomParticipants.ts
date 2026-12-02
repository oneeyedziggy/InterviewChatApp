import type { Message } from '../../types/types';
import { getDmParticipants } from '../dmRooms';

/** Shared: collect candidates for trust checks and plugin inputs, not an authenticated group roster. */
export const getMlsRoomParticipantIds = ({
  room,
  roomId,
  currentUserId,
  roomMembers,
  messages,
}: {
  room: string;
  roomId: string;
  currentUserId?: string;
  roomMembers: Record<string, Set<string>>;
  messages: Message[];
}): string[] => {
  const participants = new Set<string>();
  const add = (userId: unknown) => {
    if (typeof userId === 'string' && userId.trim()) {
      participants.add(userId);
    }
  };

  add(currentUserId);
  roomMembers[roomId]?.forEach(add);
  roomMembers[room]?.forEach(add);
  getDmParticipants(room)?.forEach(add);
  messages.forEach((message) => add(message.userId));

  return [...participants];
};
