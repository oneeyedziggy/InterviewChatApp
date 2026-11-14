import signedAuth from 'k6/x/signedauth';

const expected =
  'auth-request:v2|d3M6Y2xpZW50TWVzc2FnZQ|dGVuYW50|dXNlcg|dG9rZW4|1000|2000|7|b3BlcmF0aW9uLTEyMzQ1Ng|44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a';

export default function () {
  const actual = signedAuth.canonicalInput(
    'ws:clientMessage',
    'tenant',
    'user',
    'token',
    1000,
    2000,
    7,
    'operation-123456',
    '{}',
  );
  if (actual !== expected) {
    throw new Error(`canonical input mismatch: ${actual}`);
  }
}
