export class MlsDisconnectedError extends Error {
  constructor() {
    super('Encrypted message was not sent. Reconnect and retry manually.');
    this.name = 'MlsDisconnectedError';
  }
}
