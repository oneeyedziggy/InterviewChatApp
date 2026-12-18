import { type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';
import { type Socket } from '../../utils/websocketClient';
import { type Messages } from '../../types/types';
import type { RoomDisplayChoice } from '../../modules/contract';
import type { RoomOrganization } from '../../utils/homeSocket/categoryOrganization';

export type RoomCategorySelection = { categoryId: string; revision: number };

export type JoinRequest = {
  requestingUserId: string;
  requestingUser: string;
  roomId: string;
  room: string;
  timestamp: number;
};

export type HomeAuthContextValue = {
  authToken: string;
  isSwitchingServer: boolean;
};

export type HomeRoomsContextValue = {
  username: string;
  canManageRooms: boolean;
  renameRoom: (room: string, label: string) => Promise<void>;
  deleteRoom: (room: string) => Promise<void>;
  socket: Socket | undefined;
  blockedUsers: string[];
  roomOrganization: RoomOrganization | undefined;
  createCategory: (label: string) => Promise<string>;
  moveRoomCategory: (room: string, categoryId: string) => Promise<void>;
  renameCategory: (categoryId: string, label: string) => Promise<void>;
  deleteCategory: (categoryId: string, destinationId: string) => Promise<void>;
  reorderCategory: (categoryId: string, beforeId?: string) => Promise<void>;
  reorderCategoryRoom: (
    categoryId: string,
    roomId: string,
    beforeId?: string,
  ) => Promise<void>;
  roomList: string[];
  leftRooms: Set<string>;
  roomNotifications: Record<string, number>;
  currentRoom: string;
  newRoomName: string;
  setCurrentRoom: (room: string) => void;
  setNewRoomName: (roomName: string) => void;
  hideRoom: (room: string) => void;
  showRoom: (room: string) => void;
  makeNewRoom: (
    display?: RoomDisplayChoice,
    category?: RoomCategorySelection,
  ) => void | Promise<void>;
};

export type HomeComposerContextValue = {
  socket: Socket | undefined;
  username: string;
  currentRoom: string;
  roomMembers: Record<string, Set<string>>;
  chatValues: Messages;
  blockedUsers: string[];
  userDraftMessage: string;
  replyingTo: number | undefined;
  editingMessageTimestamp: number | undefined;
  editingMessageId: string | undefined;
  setUserDraftMessage: (message: string) => void;
  onDraftKeyDownHandler: (
    e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => void;
  doSend: () => Promise<void>;
  handleRequestAccess: (
    messageUserId: string,
    room: string,
    messageTimestamp: number,
  ) => void;
  handleGrantAccess: (
    requestingUserId: string,
    originalRoom: string,
    messageTimestamp: number,
  ) => Promise<void>;
  handleSelectVersion: (
    room: string,
    messageTimestamp: number,
    versionIndex: number,
  ) => Promise<void>;
  handleReply: (timestamp: number) => void;
  handleEdit: (
    messageTimestamp: number,
    content: string,
    messageId?: string,
  ) => void;
  handleDeleteMessage: (messageTimestamp: number, messageId?: string) => void;
  handleVote: (
    room: string,
    messageTimestamp: number,
    voteType: 'up' | 'down',
  ) => void;
  handleCancelReplyOrEdit: () => void;
};

export type HomePresenceContextValue = {
  username: string;
  blockedUsers: string[];
  loggedInUsers: string[];
  activeUsers: string[];
  userLastSeen: Record<string, number>;
  userJoinOrder?: string[];
  activeJoinRequests: JoinRequest[];
  currentRoom: string;
  handleMessageUser: (targetUser: string) => void;
  handleSendPublicKeyToUser: (
    targetUser: string,
    password: string,
  ) => Promise<boolean>;
  handleImportTransferredAccount: (
    fromUser: string,
    encryptedPackage: string,
  ) => Promise<{ success: boolean; message: string }>;
  handleBlockUser: (targetUser: string) => void;
  handleUnblockUser: (targetUser: string) => void;
  handleVoteJoin: (
    requestingUserId: string,
    requestingUser: string,
    roomId: string,
    room: string,
    vote: boolean,
  ) => void;
  handleLogout: () => Promise<void>;
};

export type HomePageState = {
  authToken: string;
  username: string;
  isSwitchingServer: boolean;
  roomList: string[];
  roomOrganization: RoomOrganization | undefined;
  leftRooms: Set<string>;
  roomNotifications: Record<string, number>;
  hiddenDmUnreadBaseline: Record<string, number>;
  currentRoom: string;
  roomMembers: Record<string, Set<string>>;
  chatValues: Messages;
  blockedUsers: string[];
  loggedInUsers: string[];
  activeUsers: string[];
  userLastSeen: Record<string, number>;
  userJoinOrder?: string[];
  activeJoinRequests: JoinRequest[];
  newRoomName: string;
  userDraftMessage: string;
  replyingTo: number | undefined;
  editingMessageTimestamp: number | undefined;
  editingMessageId: string | undefined;
  socket: Socket | undefined;
  getSocket: () => Socket | undefined;
  setSocket: (next: Socket | undefined) => void;
  setCurrentRoom: (room: string) => void;
  setNewRoomName: (roomName: string) => void;
  setUserDraftMessage: (message: string) => void;
  setLeftRoomsState: Dispatch<SetStateAction<Set<string>>>;
  setHiddenDmUnreadBaselineState: Dispatch<
    SetStateAction<Record<string, number>>
  >;
  setChatValuesState: Dispatch<SetStateAction<Messages>>;
  setBlockedUsersState: Dispatch<SetStateAction<string[]>>;
  setAuthTokenState: Dispatch<SetStateAction<string>>;
  setUsernameState: Dispatch<SetStateAction<string>>;
  setReplyingToState: Dispatch<SetStateAction<number | undefined>>;
  setEditingMessageTimestampState: Dispatch<SetStateAction<number | undefined>>;
  setEditingMessageIdState: Dispatch<SetStateAction<string | undefined>>;
  setUserDraftMessageState: Dispatch<SetStateAction<string>>;
};
