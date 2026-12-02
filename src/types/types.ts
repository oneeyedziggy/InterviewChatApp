export type MessageVersion = {
  encryptedMessage?: string; // Single ciphertext encrypted to multiple recipients
  encryptedFor?: Record<string, string>; // Per-user ciphertext map
  version: number;
  changeSummary?: string; // e.g., "added key for user X", "user edited message content"
  timestamp: number;
};

/** MLS-only: public-facing details derived from local message verification, not wire fields. */
export type MessageSecurityInfo = {
  protocol: string;
  cipherSuite: string;
  verification: 'verified' | 'failed';
  senderUserId: string;
  senderDeviceId: string;
  senderDeviceLabel?: string;
  identityTrust: 'verified-in-person' | 'trusted-on-first-use' | 'trusted' | 'changed';
  openPgpFingerprint: string;
  mlsSignatureKeyFingerprint: string;
  manifestSequence: number;
  groupId: string;
  epoch: number;
  memberDeviceCount: number;
  messageId: string;
  serverSequence: number;
  editVersionCount: number;
  missingEarlierMessages: number;
  sentAt?: number;
  receivedAt?: number;
};

export type Message = {
  id?: string;
  timestamp: number;
  username?: string;
  userId: string;
  roomId: string;
  content: string;
  keyTransferEncryptedPackage?: string;
  keyTransferFromUserId?: string;
  encryptedMessage?: string; // Single ciphertext encrypted to multiple recipients
  encryptedFor?: Record<string, string>; // Map of userId -> encrypted message
  versions?: MessageVersion[]; // Array of message versions, newest first
  currentVersion?: number; // Index of current version in versions array
  replyTo?: number; // Timestamp of the message this is replying to
  visibleTo?: string[]; // List of userIds who can see this message
  voteTotal?: number; // Total vote count (upvotes - downvotes)
  userVotes?: Record<string, 'up' | 'down'>; // Map of userId -> vote type
  edited?: boolean; // Whether the message has been edited
  deleted?: boolean; // Whether the message was deleted by the original author
};

export type MessageCore = Omit<Message, 'content'>;

export type WireMessage = MessageCore & {
  content?: never;
};

export type DecryptedMessage = MessageCore & {
  content: string;
};

export type WireMessages = {
  [key: string]: WireMessage[];
};
export type Messages = {
  [key: string]: Message[];
};
