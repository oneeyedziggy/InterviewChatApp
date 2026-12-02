export type MlsSeenEntry = [participant: 0 | 1, deviceId: string, counter: number];

const DEVICE_ID = /^[A-Za-z0-9_=-]{1,128}$/;
const MAX_DM_DEVICES = 64;

const validateEntry = (value: unknown): MlsSeenEntry => {
  if (!Array.isArray(value) || value.length !== 3 ||
      (value[0] !== 0 && value[0] !== 1) ||
      typeof value[1] !== 'string' || !DEVICE_ID.test(value[1]) ||
      typeof value[2] !== 'number' || !Number.isSafeInteger(value[2]) || value[2] < 1) {
    throw new Error('The MLS seen vector is invalid.');
  }
  return [value[0], value[1], value[2]];
};

export const parseSeenVector = (value: unknown): MlsSeenEntry[] => {
  if (!Array.isArray(value) || value.length > MAX_DM_DEVICES) {
    throw new Error('The MLS seen vector is invalid.');
  }
  const entries = value.map(validateEntry);
  const devices = new Set(entries.map(([participant, deviceId]) =>
    JSON.stringify([participant, deviceId]),
  ));
  if (devices.size !== entries.length) {
    throw new Error('The MLS seen vector contains duplicate devices.');
  }
  return entries;
};

export const buildSeenVector = (
  highestCounters: Record<string, number>,
  participants: [string, string],
  epoch: number,
  localDevice: { userId: string; deviceId: string },
): MlsSeenEntry[] => {
  const ordered = [...participants].sort();
  const entries: MlsSeenEntry[] = [];
  for (const [key, counter] of Object.entries(highestCounters)) {
    const last = key.lastIndexOf(':');
    const previous = key.lastIndexOf(':', last - 1);
    const userId = key.slice(0, previous);
    const deviceId = key.slice(previous + 1, last);
    const epochText = key.slice(last + 1);
    if (previous < 1 || !DEVICE_ID.test(deviceId) || !/^(?:0|[1-9]\d*)$/.test(epochText) ||
        !Number.isSafeInteger(Number(epochText))) {
      throw new Error('The saved MLS counter identity is invalid.');
    }
    if (Number(epochText) !== epoch || counter === 0) continue;
    const participant = ordered.indexOf(userId);
    if ((participant !== 0 && participant !== 1) ||
        !Number.isSafeInteger(counter) || counter < 1) {
      throw new Error('The saved MLS counter does not match this DM.');
    }
    if (userId === localDevice.userId && deviceId === localDevice.deviceId) continue;
    entries.push([participant, deviceId, counter]);
  }
  entries.sort((left, right) =>
    left[0] - right[0] || (left[1] < right[1] ? -1 : left[1] > right[1] ? 1 : 0),
  );
  return parseSeenVector(entries);
};
