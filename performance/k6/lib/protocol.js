import crypto from 'k6/crypto';
import ws from 'k6/ws';
import http from 'k6/http';
import encoding from 'k6/encoding';
import signedAuth from 'k6/x/signedauth';

import { assertSafeTarget, parseTarget } from './fixtures.js';

export const events = Object.freeze({
  connect: 'connect',
  status: 'status',
  requestInitialData: 'clientRequestInitialData',
  initialData: 'initialData',
  newRoom: 'clientNewRoom',
  serverNewRoom: 'serverNewRoom',
  message: 'clientMessage',
  serverMessage: 'serverMessage',
  actionResult: 'serverActionResult',
  operationResult: 'authOperationResult',
});

export function websocketURL(baseURL, serverId = '') {
  assertSafeTarget(baseURL);
  const parsed = parseTarget(baseURL);
  const scheme =
    parsed.scheme === 'https' || parsed.scheme === 'wss' ? 'wss' : 'ws';
  const path = `${parsed.path.replace(/\/$/, '')}/ws/`;
  const query = serverId ? `?server=${encodeURIComponent(serverId)}` : '';
  return `${scheme}://${parsed.authority}${path}${query}`;
}

export function wireEnvelope(event, payload) {
  return JSON.stringify({ event, payload });
}

export function parseEnvelope(raw) {
  const envelope = JSON.parse(raw);
  if (!envelope || typeof envelope.event !== 'string') {
    throw new Error('invalid WebSocket envelope');
  }
  return envelope;
}

export function signedPayload(actor, event, payload, operationId = '') {
  const signedBody = {
    ...payload,
    userId: actor.userId,
    sessionId: actor.sessionId,
  };
  delete signedBody.auth;
  const auth = signedAuth.sign(
    actor.privateKey,
    `ws:${event}`,
    actor.serverId,
    actor.userId,
    actor.sessionId,
    JSON.stringify(signedBody),
    operationId,
  );
  return { auth };
}

export function authenticateActors(manifest) {
  assertSafeTarget(manifest.baseUrl);
  const endpoint = `${manifest.baseUrl.replace(/\/$/, '')}/api/login?server=${encodeURIComponent(manifest.serverId)}`;
  const params = { headers: { 'Content-Type': 'application/json' } };
  const actors = manifest.actors.map((actor) => {
    const issued = http.post(
      endpoint,
      JSON.stringify({ userId: actor.userId, publicKey: actor.publicKey }),
      params,
    );
    if (issued.status !== 200)
      throw new Error('Unable to issue fixture login challenge');
    const challenge = issued.json('challenge');
    const fields = typeof challenge === 'string' ? challenge.split('|') : [];
    const now = Date.now();
    if (
      fields.length !== 7 ||
      fields[0] !== 'auth-login:v2' ||
      encoding.b64decode(fields[1], 'rawurl', 's') !== manifest.serverId ||
      encoding.b64decode(fields[2], 'rawurl', 's') !== actor.userId ||
      !Number.isSafeInteger(Number(fields[3])) ||
      Number(fields[3]) <= 0 ||
      !Number.isSafeInteger(Number(fields[4])) ||
      Number(fields[4]) <= 0 ||
      Number(fields[4]) > now + 30000 ||
      !Number.isSafeInteger(Number(fields[5])) ||
      Number(fields[5]) <= now ||
      Number(fields[5]) <= Number(fields[4]) ||
      Number(fields[5]) - Number(fields[4]) > 120000 ||
      !/^[A-Za-z0-9_-]{43}$/.test(fields[6])
    ) {
      throw new Error('Invalid or mismatched fixture login challenge');
    }
    const signature = signedAuth.signText(actor.privateKey, challenge);
    const verified = http.post(
      endpoint,
      JSON.stringify({ userId: actor.userId, challenge, signature }),
      params,
    );
    if (verified.status !== 200)
      throw new Error('Fixture login proof rejected');
    const result = verified.json();
    if (
      result.userId !== actor.userId ||
      typeof result.sessionId !== 'string' ||
      result.sessionId.split('.').length !== 5
    ) {
      throw new Error('Fixture login did not return a bound JWE session');
    }
    return {
      ...actor,
      serverId: manifest.serverId,
      sessionId: result.sessionId,
    };
  });
  return { ...manifest, actors };
}

export function sendEvent(socket, event, payload) {
  socket.send(wireEnvelope(event, payload));
}

export function sendSignedEvent(
  socket,
  actor,
  event,
  payload,
  operationId = '',
) {
  sendEvent(socket, event, signedPayload(actor, event, payload, operationId));
}

export function requestInitialData(socket, actor) {
  sendSignedEvent(socket, actor, events.requestInitialData, {
    userId: actor.userId,
    sessionId: actor.sessionId,
    defaultRoom: 'general',
    currentRoom: 'general',
    currentRoomId: 'general',
    openRooms: ['general'],
    openRoomIds: [],
  });
}

export function createOpaqueRoom(socket, actor, roomName) {
  const timestamp = Date.now();
  const roomNameHash = crypto.sha256(roomName.trim().toLowerCase(), 'hex');
  const roomNameCiphertext = `perf-room-v1:${roomNameHash}`;
  sendSignedEvent(socket, actor, events.newRoom, {
    roomNameCiphertext,
    roomNameHash,
    roomDirectoryUpdatedAt: timestamp,
    userId: actor.userId,
    sessionId: actor.sessionId,
  });
}

export function authoritativeRoomIDs(payload) {
  const ciphertexts = payload?.roomNameCiphertexts;
  if (!ciphertexts || typeof ciphertexts !== 'object') {
    return [];
  }
  return Object.keys(ciphertexts).filter((roomId) => roomId.trim() !== '');
}

export function sendOpaqueMessage(socket, actor, roomId, ciphertext) {
  sendSignedEvent(socket, actor, events.message, {
    roomId,
    encryptedMessage: ciphertext,
    userId: actor.userId,
    sessionId: actor.sessionId,
  });
}

export function connectActor(baseURL, serverId, handlers = {}, params = {}) {
  const url = websocketURL(baseURL, serverId);
  return ws.connect(url, params, (socket) => {
    socket.on('open', () => handlers.open?.(socket));
    socket.on('message', (raw) => {
      try {
        const envelope = parseEnvelope(raw);
        handlers.message?.(socket, envelope);
        handlers[envelope.event]?.(socket, envelope.payload, envelope);
        const alias = Object.keys(events).find(
          (name) => events[name] === envelope.event,
        );
        if (alias && alias !== envelope.event)
          handlers[alias]?.(socket, envelope.payload, envelope);
      } catch (error) {
        handlers.error?.(socket, error);
      }
    });
    socket.on('error', (error) => handlers.error?.(socket, error));
    socket.on('close', () => handlers.close?.(socket));
    if (handlers.timeoutMs) {
      socket.setTimeout(() => {
        handlers.timeout?.(socket);
        socket.close();
      }, handlers.timeoutMs);
    }
  });
}
