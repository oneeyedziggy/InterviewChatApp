import { describe, expect, it } from 'vitest';
import { buildSeenVector, parseSeenVector } from './seenVector';

describe('MLS seen vectors', () => {
  it('uses the current epoch and stable participant order for each device', () => {
    expect(buildSeenVector({
      'bob:b-device:2': 4,
      'alice:with:colon:a-device:2': 3,
      'bob:old-device:1': 9,
      'bob:self-device:2': 2,
    }, ['bob', 'alice:with:colon'], 2, {
      userId: 'bob', deviceId: 'self-device',
    })).toEqual([[0, 'a-device', 3], [1, 'b-device', 4]]);
  });

  it('rejects invalid entries, duplicate devices, and oversized vectors', () => {
    for (const invalid of [
      null,
      [[2, 'device', 1]],
      [[0, 'not:a-device', 1]],
      [[0, 'device', 0]],
      [[0, 'device', 1.5]],
      [[0, 'device', Number.MAX_SAFE_INTEGER + 1]],
      [[0, 'device', 1], [0, 'device', 2]],
      Array.from({ length: 65 }, (_, index) => [0, `device-${index}`, 1]),
    ]) {
      expect(() => parseSeenVector(invalid)).toThrow('MLS seen vector');
    }
  });

  it('distinguishes identical device IDs belonging to different users', () => {
    expect(buildSeenVector(
      { 'alice:shared:2': 1, 'bob:shared:2': 2 },
      ['alice', 'bob'], 2, { userId: 'bob', deviceId: 'local' },
    )).toEqual([[0, 'shared', 1], [1, 'shared', 2]]);
  });

  it('rejects saved counters whose identity does not belong to the DM', () => {
    expect(() => buildSeenVector(
      { 'other:device:2': 1 },
      ['alice', 'bob'], 2, { userId: 'alice', deviceId: 'self' },
    )).toThrow('does not match this DM');
  });
});
