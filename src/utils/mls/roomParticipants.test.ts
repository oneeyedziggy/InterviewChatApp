import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDmParticipants: vi.fn(),
}));

vi.mock('../dmRooms', () => mocks);

import { getMlsRoomParticipantIds } from './roomParticipants';

describe('getMlsRoomParticipantIds', () => {
  beforeEach(() => {
    mocks.getDmParticipants.mockReset();
    mocks.getDmParticipants.mockReturnValue(null);
  });

  it('combines canonical room members, DM participants, authors, and self without duplicates', () => {
    mocks.getDmParticipants.mockReturnValue(['self', 'peer']);
    expect(
      getMlsRoomParticipantIds({
        room: 'direct-room',
        roomId: 'room-id',
        currentUserId: 'self',
        roomMembers: {
          'room-id': new Set(['self', 'peer', 'third']),
          'direct-room': new Set(['fourth']),
        },
        messages: [
          { userId: 'peer' } as never,
          { userId: 'fifth' } as never,
        ],
      }),
    ).toEqual(['self', 'peer', 'third', 'fourth', 'fifth']);
  });

  it('ignores malformed and blank identifiers', () => {
    expect(
      getMlsRoomParticipantIds({
        room: 'room',
        roomId: 'room-id',
        currentUserId: ' ',
        roomMembers: { 'room-id': new Set(['', 'member']) },
        messages: [{ userId: '' } as never],
      }),
    ).toEqual(['member']);
  });
});
