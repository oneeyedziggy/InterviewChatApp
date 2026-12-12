export const DEFAULT_ROOM = 'general';
export const VALIDATION = {
  MAX_NAME_LENGTH: 100,
  MIN_USERNAME_LENGTH: 8,
  MIN_PASSWORD_LENGTH: 10,
  MAX_PASSWORD_LENGTH_EXCLUSIVE: 256,
} as const;

export const SOCKET_EVENTS = {
  CLIENT_MESSAGE: 'clientMessage',
  CLIENT_NEW_ROOM: 'clientNewRoom',
  CLIENT_ROOM_RENAME: 'clientRoomRename',
  CLIENT_ROOM_DELETE: 'clientRoomDelete',
  SERVER_ROOM_UPDATED: 'serverRoomUpdated',
  CLIENT_DISCONNECTING: 'clientDisconnecting',
  CLIENT_REQUEST_ACCESS: 'clientRequestAccess',
  CLIENT_GRANT_ACCESS: 'clientGrantAccess',
  CLIENT_DENY_ACCESS: 'clientDenyAccess',
  CLIENT_LEAVE_ROOM: 'clientLeaveRoom',
  CLIENT_REJOIN_ROOM: 'clientRejoinRoom',
  CLIENT_VOTE_JOIN: 'clientVoteJoin',
  CLIENT_REQUEST_INITIAL_DATA: 'clientRequestInitialData',
  CLIENT_REQUEST_ROOM_DATA: 'clientRequestRoomData',
  CLIENT_REQUEST_ROOM_WINDOW: 'clientRequestRoomWindow',
  SERVER_MESSAGE: 'serverMessage',
  SERVER_MODULE_EVENT: 'serverModuleEvent',
  SERVER_NEW_ROOM: 'serverNewRoom',
  SERVER_USER_LIST_UPDATE: 'serverUserListUpdate',
  SERVER_ACCESS_REQUEST: 'serverAccessRequest',
  SERVER_ACCESS_DENIED: 'serverAccessDenied',
  SERVER_JOIN_REQUEST: 'serverJoinRequest',
  SERVER_JOIN_APPROVED: 'serverJoinApproved',
  SERVER_JOIN_DENIED: 'serverJoinDenied',
  CLIENT_VOTE_MESSAGE: 'clientVoteMessage',
  CLIENT_EDIT_MESSAGE: 'clientEditMessage',
  CLIENT_DELETE_MESSAGE: 'clientDeleteMessage',
  CLIENT_SEND_PUBLIC_KEY: 'clientSendPublicKey',
  CLIENT_IDENTITY_DIRECTORY_REFRESH: 'clientIdentityDirectoryRefresh',
  CLIENT_CATEGORY_CREATE: 'clientCategoryCreate',
  CLIENT_CATEGORY_MOVE_ROOM: 'clientCategoryMoveRoom',
  CLIENT_CATEGORY_REFRESH: 'clientCategoryRefresh',
  CLIENT_CATEGORY_RENAME: 'clientCategoryRename',
  CLIENT_CATEGORY_DELETE: 'clientCategoryDelete',
  CLIENT_CATEGORY_REORDER: 'clientCategoryReorder',
  CLIENT_CATEGORY_REORDER_ROOM: 'clientCategoryReorderRoom',
  CLIENT_CATEGORY_ACTIVITY: 'clientCategoryActivity',
  SERVER_ROOM_ORGANIZATION: 'serverRoomOrganization',
  SERVER_PUBLIC_KEY_RECEIVED: 'serverPublicKeyReceived',
  SERVER_IDENTITY_DIRECTORY_REFRESH: 'serverIdentityDirectoryRefresh',
  SERVER_VOTE_UPDATE: 'serverVoteUpdate',
  SERVER_ACTION_RESULT: 'serverActionResult',
  // MLS-only wire events; ordinary chat keeps its existing send/receive events.
  CLIENT_MLS_PUBLISH_MANIFEST: 'clientMlsPublishManifest',
  CLIENT_MLS_GET_MANIFESTS: 'clientMlsGetManifests',
  CLIENT_MLS_ACQUIRE_LEASE: 'clientMlsAcquireLease',
  CLIENT_MLS_KEY_PACKAGE_INVENTORY: 'clientMlsKeyPackageInventory',
  CLIENT_MLS_UPLOAD_KEY_PACKAGES: 'clientMlsUploadKeyPackages',
  CLIENT_MLS_CLAIM_KEY_PACKAGES: 'clientMlsClaimKeyPackages',
  CLIENT_MLS_CREATE_GROUP: 'clientMlsCreateGroup',
  CLIENT_MLS_COMMIT: 'clientMlsCommit',
  CLIENT_MLS_SEND: 'clientMlsSend',
  CLIENT_MLS_FETCH: 'clientMlsFetch',
  CLIENT_MLS_FETCH_WELCOMES: 'clientMlsFetchWelcomes',
  CLIENT_MLS_ACK: 'clientMlsAck',
  SERVER_MLS_DELIVER: 'serverMlsDeliver',
  SERVER_MLS_WELCOME: 'serverMlsWelcome',
  INITIAL_DATA: 'initialData',
  CONNECT: 'connect',
  DISCONNECT: 'disconnect',
  DISCONNECTING: 'disconnecting',
  STATUS: 'status',
} as const;

export const SYSTEM_MESSAGES = {
  USER_JOINED: '<-- has entered the room',
  USER_LEFT: 'says "smell ya\' later" -->',
} as const;

export const FEATURES = {
  MESSAGE_VOTING: true, // Enable/disable message voting feature
} as const;

export const MESSAGE_LIMITS = {
  WARN_TEXT_BYTES: 800,
  MAX_TEXT_BYTES: 1000,
  SERVER_CIPHERTEXT_RATIO: 3.3,
  MAX_CIPHERTEXT_BYTES: 3300,
} as const;
