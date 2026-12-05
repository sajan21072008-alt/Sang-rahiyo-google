import { Timestamp } from 'firebase/firestore';

export interface UserPublicProfile {
  uid: string;
  username: string;
  usernameLower: string;
  displayName: string;
  bio: string;
  note: string;
  noteSongTitle?: string;
  noteSongArtist?: string;
  noteSongPreviewUrl?: string;
  noteSongArtworkUrl?: string;
  noteSongClipStart?: number;
  noteSongClipEnd?: number;
  avatarUrl: string;
  isDiscoverable: boolean;
  lastActiveAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserNoteClip {
  uid: string;
  audioDataUrl: string;
  durationSec: number;
  updatedAt: Timestamp | null;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Conversation {
  id: string;
  participantIds: string[];
  createdBy: string;
  lastMessageText: string;
  lastMessageSenderId: string;
  lastMessageAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ConversationMember {
  uid: string;
  conversationId: string;
  joinedAt: Timestamp | null;
  lastReadAt: Timestamp | null;
  typingAt: Timestamp | null;
}

export type MessageType = 'text' | 'heart' | 'ai';

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  text: string;
  type: MessageType;
  replyToId: string;
  replyToPreview: string;
  likedBy: string[];
  isDeleted: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserChatSetting {
  uid: string;
  conversationId: string;
  isPinned: boolean;
  pinnedAt?: Timestamp | null;
  isHidden: boolean;
  clearedAt?: Timestamp | null;
  lockHash: string;
  updatedAt: Timestamp | null;
}

