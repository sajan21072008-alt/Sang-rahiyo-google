import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getConversationId,
  MAX_AVATAR_URL,
  MAX_BIO,
  MAX_CLIP_DATA_URL,
  MAX_DISPLAY_NAME,
  MAX_LAST_MESSAGE_TEXT,
  MAX_MESSAGE_TEXT,
  MAX_NOTE,
  MAX_REPLY_PREVIEW,
  MAX_SONG_ARTIST,
  MAX_SONG_TITLE,
  MAX_SONG_URL,
  PRESET_AVATARS,
  sanitizeHandleBase,
  sanitizeHttpsUrl,
  sanitizeSongPreviewUrl,
  truncateText,
  USERNAME_REGEX,
} from '../lib/validation';
import {
  Conversation,
  ConversationMember,
  Message,
  MessageType,
  UserChatSetting,
  UserNoteClip,
  UserPrivateInfo,
  UserPublicProfile,
} from '../types/chat';

export async function ensureUserProfile(firebaseUser: User): Promise<UserPublicProfile> {
  const userPath = `users/${firebaseUser.uid}`;
  const userRef = doc(db, 'users', firebaseUser.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (existingSnap.exists()) {
    void updateDoc(userRef, {
      lastActiveAt: serverTimestamp(),
    }).catch(() => {
      // Non-critical presence heartbeat
    });
    return existingSnap.data() as UserPublicProfile;
  }

  if (!firebaseUser.emailVerified) {
    try {
      await firebaseUser.reload();
    } catch {
      // Ignore reload error; check below
    }
    if (!firebaseUser.emailVerified) {
      throw new Error(
        'Your Google account email is not verified. Please sign in with a verified Google account.',
      );
    }
  }

  const baseRaw =
    firebaseUser.email?.split('@')[0] ||
    firebaseUser.displayName ||
    `member_${firebaseUser.uid.slice(0, 6)}`;
  const baseHandle = sanitizeHandleBase(baseRaw);
  const uidSuffix = firebaseUser.uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'user';

  let chosenHandle = `${baseHandle.slice(0, 18)}_${uidSuffix}`.slice(0, 30);
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate =
      attempt === 0
        ? baseHandle
        : attempt === 7
          ? `${baseHandle.slice(0, 18)}_${uidSuffix}`.slice(0, 30)
          : `${baseHandle.slice(0, 20)}_${Math.floor(1000 + Math.random() * 9000)}`;
    const claimRef = doc(db, 'usernames', candidate);
    try {
      const claimSnap = await getDoc(claimRef);
      if (!claimSnap.exists() || claimSnap.data()?.uid === firebaseUser.uid) {
        chosenHandle = candidate;
        break;
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `usernames/${candidate}`);
    }
  }

  const displayName =
    (firebaseUser.displayName || chosenHandle).trim().slice(0, MAX_DISPLAY_NAME) || chosenHandle;
  const fallbackAvatar = PRESET_AVATARS[0].url;
  const initialAvatar =
    firebaseUser.photoURL && firebaseUser.photoURL.length <= MAX_AVATAR_URL
      ? firebaseUser.photoURL
      : fallbackAvatar;

  const publicProfilePayload = {
    uid: firebaseUser.uid,
    username: chosenHandle,
    usernameLower: chosenHandle,
    displayName,
    bio: '',
    note: '',
    noteSongTitle: '',
    noteSongArtist: '',
    noteSongPreviewUrl: '',
    noteSongArtworkUrl: '',
    avatarUrl: initialAvatar,
    isDiscoverable: true,
    lastActiveAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const privatePayload = {
    uid: firebaseUser.uid,
    email: (firebaseUser.email || `${firebaseUser.uid}@users.sangrahiyo`).slice(0, 254),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const claimPayload = {
    uid: firebaseUser.uid,
    usernameLower: chosenHandle,
    updatedAt: serverTimestamp(),
  };

  const batch = writeBatch(db);
  batch.set(userRef, publicProfilePayload);
  batch.set(doc(db, 'users', firebaseUser.uid, 'private', 'info'), privatePayload);
  batch.set(doc(db, 'usernames', chosenHandle), claimPayload);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  try {
    const createdSnap = await getDoc(userRef);
    if (createdSnap.exists()) {
      return createdSnap.data() as UserPublicProfile;
    }
  } catch {
    // Fall back to local representation if post-commit read lags
  }

  const nowTs = Timestamp.now();
  return {
    ...publicProfilePayload,
    lastActiveAt: nowTs,
    createdAt: nowTs,
    updatedAt: nowTs,
  };
}

export async function getUserPrivateInfo(uid: string): Promise<UserPrivateInfo | null> {
  const path = `users/${uid}/private/info`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
    return snap.exists() ? (snap.data() as UserPrivateInfo) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getUserProfile(uid: string): Promise<UserPublicProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserPublicProfile) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function checkUsernameAvailability(
  username: string,
  currentUid: string,
): Promise<{ available: boolean; normalized: string }> {
  const normalized = username.trim().toLowerCase();
  if (!USERNAME_REGEX.test(username.trim())) {
    return { available: false, normalized };
  }
  const path = `usernames/${normalized}`;
  try {
    const snap = await getDoc(doc(db, 'usernames', normalized));
    if (!snap.exists()) {
      return { available: true, normalized };
    }
    const data = snap.data() as { uid: string };
    return { available: data.uid === currentUid, normalized };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface ProfileUpdateInput {
  displayName: string;
  username: string;
  bio: string;
  avatarUrl: string;
  isDiscoverable: boolean;
}

export interface NoteUpdateInput {
  note: string;
  noteSongTitle?: string;
  noteSongArtist?: string;
  noteSongPreviewUrl?: string;
  noteSongArtworkUrl?: string;
  noteSongClipStart?: number;
  noteSongClipEnd?: number;
  uploadedClip?: {
    audioDataUrl: string;
    durationSec: number;
  } | null;
}

const noteClipAudioCache = new Map<string, { url: string; fetchedAt: number }>();

export async function resolveNoteSongAudioUrl(previewUrl?: string): Promise<string> {
  if (!previewUrl) return '';
  if (!previewUrl.startsWith('clip://')) {
    return previewUrl;
  }
  const uid = previewUrl.slice('clip://'.length).trim();
  if (!uid) return '';

  const cached = noteClipAudioCache.get(uid);
  if (cached && Date.now() - cached.fetchedAt < 30_000) {
    return cached.url;
  }

  try {
    const snap = await getDoc(doc(db, 'userNoteClips', uid));
    if (!snap.exists()) return '';
    const data = snap.data() as UserNoteClip;
    if (!data.audioDataUrl) return '';
    noteClipAudioCache.set(uid, { url: data.audioDataUrl, fetchedAt: Date.now() });
    return data.audioDataUrl;
  } catch {
    return '';
  }
}

export async function updateUserNote(uid: string, input: NoteUpdateInput): Promise<void> {
  const cleanNote = input.note.trim().slice(0, MAX_NOTE);
  const cleanSongTitle = (input.noteSongTitle || '').trim().slice(0, MAX_SONG_TITLE);
  const cleanSongArtist = (input.noteSongArtist || '').trim().slice(0, MAX_SONG_ARTIST);
  const cleanSongArtworkUrl = sanitizeHttpsUrl(input.noteSongArtworkUrl, MAX_SONG_URL);

  let cleanSongPreviewUrl = sanitizeSongPreviewUrl(input.noteSongPreviewUrl, MAX_SONG_URL);
  const clipStart =
    typeof input.noteSongClipStart === 'number' && Number.isFinite(input.noteSongClipStart)
      ? Math.max(0, Math.min(30, Number(input.noteSongClipStart.toFixed(1))))
      : 0;
  const clipEnd =
    typeof input.noteSongClipEnd === 'number' && Number.isFinite(input.noteSongClipEnd)
      ? Math.max(0, Math.min(30, Number(input.noteSongClipEnd.toFixed(1))))
      : 30;

  const clipRef = doc(db, 'userNoteClips', uid);

  if (input.uploadedClip && input.uploadedClip.audioDataUrl) {
    if (input.uploadedClip.audioDataUrl.length > MAX_CLIP_DATA_URL) {
      throw new Error('Audio clip exceeds maximum size.');
    }
    try {
      await setDoc(clipRef, {
        uid,
        audioDataUrl: input.uploadedClip.audioDataUrl,
        durationSec: Math.max(0, Math.min(31, Number(input.uploadedClip.durationSec.toFixed(2)))),
        updatedAt: serverTimestamp(),
      });
      noteClipAudioCache.set(uid, {
        url: input.uploadedClip.audioDataUrl,
        fetchedAt: Date.now(),
      });
      cleanSongPreviewUrl = `clip://${uid}`;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `userNoteClips/${uid}`);
    }
  } else if (!cleanSongPreviewUrl.startsWith('clip://')) {
    noteClipAudioCache.delete(uid);
    void deleteDoc(clipRef).catch(() => {
      // Ignore cleanup error if clip doc doesn't exist
    });
  }

  const userPath = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      note: cleanNote,
      noteSongTitle: cleanSongTitle,
      noteSongArtist: cleanSongArtist,
      noteSongPreviewUrl: cleanSongPreviewUrl,
      noteSongArtworkUrl: cleanSongArtworkUrl,
      noteSongClipStart: clipStart,
      noteSongClipEnd: clipEnd,
      updatedAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export async function updateUserProfile(
  uid: string,
  previousUsernameLower: string,
  input: ProfileUpdateInput,
): Promise<void> {
  const cleanUsername = input.username.trim();
  const cleanUsernameLower = cleanUsername.toLowerCase();
  const cleanDisplayName = input.displayName.trim().slice(0, MAX_DISPLAY_NAME);
  const cleanBio = input.bio.trim().slice(0, MAX_BIO);
  const cleanAvatar = input.avatarUrl.trim();

  if (!cleanDisplayName) {
    throw new Error('Display name cannot be empty.');
  }
  if (!USERNAME_REGEX.test(cleanUsername)) {
    throw new Error('Username must be 3–30 characters using letters, numbers, dots, or underscores.');
  }
  if (cleanAvatar.length > MAX_AVATAR_URL) {
    throw new Error('Avatar URL or image exceeds maximum size.');
  }

  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  if (cleanUsernameLower !== previousUsernameLower) {
    const newClaimRef = doc(db, 'usernames', cleanUsernameLower);
    let claimSnap;
    try {
      claimSnap = await getDoc(newClaimRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `usernames/${cleanUsernameLower}`);
    }

    if (claimSnap.exists() && claimSnap.data().uid !== uid) {
      throw new Error(`@${cleanUsernameLower} is already taken. Try another handle.`);
    }

    const oldClaimRef = doc(db, 'usernames', previousUsernameLower);
    let oldClaimSnap;
    try {
      oldClaimSnap = await getDoc(oldClaimRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `usernames/${previousUsernameLower}`);
    }

    const batch = writeBatch(db);
    if (oldClaimSnap.exists() && oldClaimSnap.data().uid === uid) {
      batch.delete(oldClaimRef);
    }
    batch.set(newClaimRef, {
      uid,
      usernameLower: cleanUsernameLower,
      updatedAt: serverTimestamp(),
    });
    batch.update(userRef, {
      username: cleanUsername,
      usernameLower: cleanUsernameLower,
      displayName: cleanDisplayName,
      bio: cleanBio,
      avatarUrl: cleanAvatar,
      isDiscoverable: input.isDiscoverable,
      updatedAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    }
    return;
  }

  try {
    await updateDoc(userRef, {
      username: cleanUsername,
      usernameLower: cleanUsernameLower,
      displayName: cleanDisplayName,
      bio: cleanBio,
      avatarUrl: cleanAvatar,
      isDiscoverable: input.isDiscoverable,
      updatedAt: serverTimestamp(),
      lastActiveAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export async function updateLastActive(uid: string): Promise<void> {
  const userPath = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      lastActiveAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: UserPublicProfile | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      onData(snap.exists() ? (snap.data() as UserPublicProfile) : null);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    },
  );
}

export function subscribeDiscoverableUsers(
  onData: (users: UserPublicProfile[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'users';
  const q = query(collection(db, 'users'), where('isDiscoverable', '==', true), limit(30));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => d.data() as UserPublicProfile);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    },
  );
}

export async function searchUsers(
  searchTerm: string,
  currentUid: string,
): Promise<UserPublicProfile[]> {
  const qClean = searchTerm.trim().toLowerCase().replace(/^@/, '');
  const resultsMap = new Map<string, UserPublicProfile>();

  try {
    const snap = await getDocs(
      query(collection(db, 'users'), where('isDiscoverable', '==', true), limit(30)),
    );
    for (const docSnap of snap.docs) {
      const profile = docSnap.data() as UserPublicProfile;
      if (profile.uid === currentUid) continue;
      if (
        !qClean ||
        profile.usernameLower.includes(qClean) ||
        profile.displayName.toLowerCase().includes(qClean)
      ) {
        resultsMap.set(profile.uid, profile);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }

  // Exact handle lookup so users beyond the first 30 can always be found by exact @username
  if (qClean && /^[a-z0-9_.]{3,30}$/.test(qClean)) {
    try {
      const claimSnap = await getDoc(doc(db, 'usernames', qClean));
      if (claimSnap.exists()) {
        const ownerUid = (claimSnap.data() as { uid: string }).uid;
        if (ownerUid !== currentUid && !resultsMap.has(ownerUid)) {
          const userSnap = await getDoc(doc(db, 'users', ownerUid));
          if (userSnap.exists()) {
            const profile = userSnap.data() as UserPublicProfile;
            if (profile.isDiscoverable) {
              resultsMap.set(profile.uid, profile);
            }
          }
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `usernames/${qClean}`);
    }
  }

  return Array.from(resultsMap.values()).sort((a, b) => {
    const aStarts = a.usernameLower.startsWith(qClean) ? 0 : 1;
    const bStarts = b.usernameLower.startsWith(qClean) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.displayName.localeCompare(b.displayName);
  });
}

export async function ensureConversation(currentUid: string, otherUid: string): Promise<string> {
  if (currentUid === otherUid) {
    throw new Error('Cannot start a direct chat with yourself.');
  }
  const convId = getConversationId(currentUid, otherUid);
  const convPath = `conversations/${convId}`;
  const convRef = doc(db, 'conversations', convId);

  let convSnap;
  try {
    convSnap = await getDoc(convRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, convPath);
  }

  const participants = [currentUid, otherUid].sort();

  if (convSnap.exists()) {
    // Self-heal missing member docs if any
    for (const uid of participants) {
      const memberRef = doc(db, 'conversations', convId, 'members', uid);
      try {
        const memberSnap = await getDoc(memberRef);
        if (!memberSnap.exists()) {
          await setDoc(memberRef, {
            uid,
            conversationId: convId,
            joinedAt: serverTimestamp(),
            lastReadAt: serverTimestamp(),
            typingAt: serverTimestamp(),
          });
        }
      } catch {
        // Ignore non-fatal self-heal failure
      }
    }
    return convId;
  }

  const batch = writeBatch(db);
  batch.set(convRef, {
    id: convId,
    participantIds: participants,
    createdBy: currentUid,
    lastMessageText: '',
    lastMessageSenderId: '',
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const uid of participants) {
    batch.set(doc(db, 'conversations', convId, 'members', uid), {
      uid,
      conversationId: convId,
      joinedAt: serverTimestamp(),
      lastReadAt: serverTimestamp(),
      typingAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, convPath);
  }

  return convId;
}

export function subscribeConversations(
  currentUid: string,
  onData: (conversations: Conversation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'conversations';
  const q = query(
    collection(db, 'conversations'),
    where('participantIds', 'array-contains', currentUid),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => d.data({ serverTimestamps: 'estimate' }) as Conversation)
        .sort((a, b) => {
          const aMs = a.lastMessageAt?.toMillis() ?? a.updatedAt?.toMillis() ?? 0;
          const bMs = b.lastMessageAt?.toMillis() ?? b.updatedAt?.toMillis() ?? 0;
          return bMs - aMs;
        });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    },
  );
}

export function subscribeMessages(
  conversationId: string,
  onData: (messages: Message[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `conversations/${conversationId}/messages`;
  const messagesCol = collection(db, 'conversations', conversationId, 'messages');
  return onSnapshot(
    messagesCol,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => d.data({ serverTimestamps: 'estimate' }) as Message)
        .sort((a, b) => {
          const aMs = a.createdAt?.toMillis() ?? Number.MAX_SAFE_INTEGER;
          const bMs = b.createdAt?.toMillis() ?? Number.MAX_SAFE_INTEGER;
          if (aMs !== bMs) return aMs - bMs;
          return a.id.localeCompare(b.id);
        });
      onData(items.slice(-200));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    },
  );
}

export function subscribeConversationMembers(
  conversationId: string,
  onData: (members: Record<string, ConversationMember>) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `conversations/${conversationId}/members`;
  return onSnapshot(
    collection(db, 'conversations', conversationId, 'members'),
    (snapshot) => {
      const map: Record<string, ConversationMember> = {};
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data({ serverTimestamps: 'estimate' }) as ConversationMember;
        map[data.uid] = data;
      }
      onData(map);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    },
  );
}

export function createMessageId(conversationId: string): string {
  return doc(collection(db, 'conversations', conversationId, 'messages')).id;
}

export async function sendMessage(
  conversationId: string,
  senderId: string,
  recipientId: string,
  payload: {
    id?: string;
    text: string;
    type: MessageType;
    replyToId?: string;
    replyToPreview?: string;
  },
): Promise<void> {
  const cleanText = payload.text.trim().slice(0, MAX_MESSAGE_TEXT);
  if (!cleanText) return;

  const commitSend = async () => {
    const msgRef = payload.id
      ? doc(db, 'conversations', conversationId, 'messages', payload.id)
      : doc(collection(db, 'conversations', conversationId, 'messages'));
    const convRef = doc(db, 'conversations', conversationId);

    const previewText = truncateText(
      payload.type === 'heart'
        ? 'Sent a heart'
        : payload.type === 'ai'
          ? `AI: ${cleanText}`
          : cleanText,
      MAX_LAST_MESSAGE_TEXT,
    );

    const batch = writeBatch(db);
    batch.set(msgRef, {
      id: msgRef.id,
      conversationId,
      senderId,
      text: cleanText,
      type: payload.type,
      replyToId: (payload.replyToId || '').slice(0, 128),
      replyToPreview: (payload.replyToPreview || '').slice(0, MAX_REPLY_PREVIEW),
      likedBy: [],
      isDeleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(convRef, {
      lastMessageText: previewText,
      lastMessageSenderId: senderId,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  };

  try {
    await commitSend();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (
      msg.includes('No document to update') ||
      msg.includes('not-found') ||
      msg.includes('NOT_FOUND') ||
      msg.includes('permission-denied') ||
      msg.includes('PERMISSION_DENIED') ||
      msg.includes('Missing or insufficient permissions')
    ) {
      await ensureConversation(senderId, recipientId);
      try {
        await commitSend();
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.WRITE, `conversations/${conversationId}/messages`);
      }
    } else {
      handleFirestoreError(error, OperationType.WRITE, `conversations/${conversationId}/messages`);
    }
  }

  // Update sender's read receipt asynchronously without blocking message delivery
  void markConversationRead(conversationId, senderId);
}

export async function toggleMessageLike(
  conversationId: string,
  message: Message,
  currentUid: string,
): Promise<void> {
  if (message.isDeleted) return;
  const path = `conversations/${conversationId}/messages/${message.id}`;
  const hasLiked = message.likedBy.includes(currentUid);
  const nextLikedBy = hasLiked
    ? message.likedBy.filter((uid) => uid !== currentUid)
    : [...message.likedBy, currentUid].slice(0, 2);

  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', message.id), {
      likedBy: nextLikedBy,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function unsendMessage(conversationId: string, messageId: string): Promise<void> {
  const path = `conversations/${conversationId}/messages/${messageId}`;
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'messages', messageId), {
      isDeleted: true,
      text: 'Message unsent',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markConversationRead(
  conversationId: string,
  currentUid: string,
): Promise<void> {
  const memberRef = doc(db, 'conversations', conversationId, 'members', currentUid);
  try {
    await updateDoc(memberRef, {
      lastReadAt: serverTimestamp(),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('No document to update') || msg.includes('not-found') || msg.includes('NOT_FOUND')) {
      try {
        await setDoc(memberRef, {
          uid: currentUid,
          conversationId,
          joinedAt: serverTimestamp(),
          lastReadAt: serverTimestamp(),
          typingAt: serverTimestamp(),
        });
      } catch {
        // Ignore if conversation doesn't exist yet
      }
      return;
    }
    // Non-critical read-receipt error should not crash the UI
  }
}

export async function updateTypingStatus(
  conversationId: string,
  currentUid: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', conversationId, 'members', currentUid), {
      typingAt: serverTimestamp(),
    });
  } catch {
    // Silently ignore transient typing status failures
  }
}

export function isMemberTyping(member: ConversationMember | undefined, nowMs: number): boolean {
  if (!member?.typingAt || !member?.joinedAt) return false;
  const typingMs = member.typingAt.toMillis();
  const joinedMs = member.joinedAt.toMillis();
  if (Math.abs(typingMs - joinedMs) < 1000) return false;
  return nowMs - typingMs < 4500;
}

export function isConversationUnread(
  conversation: Conversation,
  currentUid: string,
  myLastRead: Timestamp | null | undefined,
): boolean {
  if (!conversation.lastMessageSenderId || conversation.lastMessageSenderId === currentUid) {
    return false;
  }
  if (!conversation.lastMessageAt) return false;
  if (!myLastRead) return true;
  return conversation.lastMessageAt.toMillis() > myLastRead.toMillis();
}

export interface ChatAiHistoryItem {
  senderName: string;
  text: string;
  isAi?: boolean;
}

export type ChatAiMode = 'ai' | 'web_research' | 'online_research';

export async function askChatAi(params: {
  prompt: string;
  currentUserName: string;
  otherUserName: string;
  history: ChatAiHistoryItem[];
  mode?: ChatAiMode;
}): Promise<{ reply: string; provider: string; mode: ChatAiMode; webUsed?: boolean }> {
  const currentAuthUser = auth.currentUser;
  if (!currentAuthUser) {
    throw new Error('Please sign in to ask AI in chat.');
  }

  const idToken = await currentAuthUser.getIdToken();
  const res = await fetch('/api/chat-ai', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(params),
  });

  const data = (await res.json().catch(() => ({}))) as {
    reply?: string;
    provider?: string;
    mode?: ChatAiMode;
    webUsed?: boolean;
    error?: string;
  };

  if (!res.ok || !data.reply) {
    throw new Error(data.error || 'AI could not respond right now.');
  }

  return {
    reply: data.reply,
    provider: data.provider || 'gemini',
    mode: data.mode || params.mode || 'ai',
    webUsed: Boolean(data.webUsed),
  };
}

export interface FirecrawlLinkSummary {
  url: string;
  title: string;
  description: string;
  imageUrl: string;
  summary: string;
}

export async function summarizeChatLink(url: string): Promise<FirecrawlLinkSummary> {
  const currentAuthUser = auth.currentUser;
  if (!currentAuthUser) {
    throw new Error('Please sign in to summarize links.');
  }

  const idToken = await currentAuthUser.getIdToken();
  const res = await fetch('/api/firecrawl/scrape', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ url }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<FirecrawlLinkSummary> & {
    error?: string;
  };

  if (!res.ok || !data.url) {
    throw new Error(data.error || 'Could not summarize this link right now.');
  }

  return {
    url: data.url,
    title: data.title || data.url,
    description: data.description || '',
    imageUrl: data.imageUrl || '',
    summary: data.summary || data.description || '',
  };
}

export function subscribeUserChatSettings(
  uid: string,
  onData: (settingsByConvId: Record<string, UserChatSetting>) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/chatSettings`;
  return onSnapshot(
    collection(db, 'users', uid, 'chatSettings'),
    (snapshot) => {
      const map: Record<string, UserChatSetting> = {};
      for (const docSnap of snapshot.docs) {
        const item = docSnap.data({ serverTimestamps: 'estimate' }) as UserChatSetting;
        map[item.conversationId || docSnap.id] = item;
      }
      onData(map);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    },
  );
}

export function isConversationHiddenForUser(
  conversation: Conversation,
  setting: UserChatSetting | undefined,
): boolean {
  if (!setting?.isHidden) return false;
  if (!conversation.lastMessageAt) return true;
  if (!setting.clearedAt) return true;
  return setting.clearedAt.toMillis() >= conversation.lastMessageAt.toMillis();
}

export async function togglePinConversation(
  uid: string,
  conversationId: string,
  nextPinned: boolean,
): Promise<void> {
  const path = `users/${uid}/chatSettings/${conversationId}`;
  const ref = doc(db, 'users', uid, 'chatSettings', conversationId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        conversationId,
        isPinned: nextPinned,
        pinnedAt: serverTimestamp(),
        isHidden: false,
        lockHash: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        isPinned: nextPinned,
        pinnedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteConversationForUser(
  uid: string,
  conversationId: string,
): Promise<void> {
  const path = `users/${uid}/chatSettings/${conversationId}`;
  const ref = doc(db, 'users', uid, 'chatSettings', conversationId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        conversationId,
        isPinned: false,
        isHidden: true,
        clearedAt: serverTimestamp(),
        lockHash: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        isHidden: true,
        isPinned: false,
        clearedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function unhideConversationForUser(
  uid: string,
  conversationId: string,
): Promise<void> {
  const path = `users/${uid}/chatSettings/${conversationId}`;
  const ref = doc(db, 'users', uid, 'chatSettings', conversationId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists() && snap.data().isHidden === true) {
      await updateDoc(ref, {
        isHidden: false,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setConversationLockHash(
  uid: string,
  conversationId: string,
  lockHash: string,
): Promise<void> {
  const path = `users/${uid}/chatSettings/${conversationId}`;
  const ref = doc(db, 'users', uid, 'chatSettings', conversationId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        conversationId,
        isPinned: false,
        isHidden: false,
        lockHash,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        lockHash,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
