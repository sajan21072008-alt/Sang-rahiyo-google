import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  LogOut,
  MessageCircleHeart,
  Moon,
  Search,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import {
  auth,
  checkGoogleRedirectResult,
  GoogleAuthFriendlyError,
} from './lib/firebase';
import { EASE_OUT_EXPO } from './lib/motion';
import { getConversationId } from './lib/validation';
import {
  deleteConversationForUser,
  ensureConversation,
  ensureUserProfile,
  getUserProfile,
  isConversationHiddenForUser,
  isConversationUnread,
  setConversationLockHash,
  subscribeConversationMembers,
  subscribeConversations,
  subscribeDiscoverableUsers,
  subscribeUserChatSettings,
  subscribeUserProfile,
  togglePinConversation,
  unhideConversationForUser,
  updateLastActive,
} from './services/chatService';
import {
  connectStreamUser,
  disconnectStreamUser,
  getStreamSnapshot,
  StreamSnapshot,
  subscribeStreamState,
  syncStreamUsersPresence,
} from './services/streamService';
import {
  Conversation,
  ConversationMember,
  Message,
  UserChatSetting,
  UserPublicProfile,
} from './types/chat';
import { AuthScreen } from './components/AuthScreen';
import { Avatar } from './components/Avatar';
import { ChatLockModal, DeleteChatModal } from './components/ChatActionModals';
import { ChatThread } from './components/ChatThread';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InboxSidebar } from './components/InboxSidebar';
import { NoteSongModal } from './components/NoteSongModal';
import { ProfileModal } from './components/ProfileModal';
import { SearchPeopleModal } from './components/SearchPeopleModal';
import { UserProfileModal } from './components/UserProfileModal';

function makeFallbackProfile(uid: string): UserPublicProfile {
  return {
    uid,
    username: 'member',
    usernameLower: 'member',
    displayName: 'Sang Rahiyo Member',
    bio: '',
    note: '',
    avatarUrl: '',
    isDiscoverable: true,
    lastActiveAt: null,
    createdAt: null,
    updatedAt: null,
  };
}

function formatBootstrapErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Failed to load profile.');
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) {
      return parsed.error;
    }
  } catch {
    // Plain message
  }
  return raw;
}

function ChatAppShell() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authRedirectError, setAuthRedirectError] = useState<GoogleAuthFriendlyError | null>(null);
  const [currentUser, setCurrentUser] = useState<UserPublicProfile | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [isRetryingProfile, setIsRetryingProfile] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [discoverableUsers, setDiscoverableUsers] = useState<UserPublicProfile[]>([]);
  const [usersCache, setUsersCache] = useState<Record<string, UserPublicProfile>>({});
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [myMemberByConvId, setMyMemberByConvId] = useState<Record<string, ConversationMember>>({});
  const [chatSettingsByConvId, setChatSettingsByConvId] = useState<Record<string, UserChatSetting>>({});
  const [unlockedConvIds, setUnlockedConvIds] = useState<Set<string>>(() => new Set());
  const [streamState, setStreamState] = useState<StreamSnapshot>(() => getStreamSnapshot());

  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeOtherUser, setActiveOtherUser] = useState<UserPublicProfile | null>(null);
  const [isPreparingThread, setIsPreparingThread] = useState(false);
  const preparePromiseRef = useRef<Promise<unknown>>(Promise.resolve());

  const [showEditProfile, setShowEditProfile] = useState(false);
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [inspectedUserState, setInspectedUserState] = useState<{
    user: UserPublicProfile;
    messages: Message[];
  } | null>(null);
  const [lockModalState, setLockModalState] = useState<{
    mode: 'unlock' | 'set' | 'manage';
    convId: string;
    otherUser: UserPublicProfile;
    onUnlocked?: () => void;
  } | null>(null);
  const [deleteModalState, setDeleteModalState] = useState<{
    convId: string;
    otherUser: UserPublicProfile;
  } | null>(null);
  const [profileTimedOut, setProfileTimedOut] = useState(false);
  const fetchedUidsRef = useRef<Set<string>>(new Set());

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      (localStorage.getItem('sang-rahiyo-theme') ?? localStorage.getItem('vela-theme')) === 'dark'
    );
  });

  // Sync dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
      localStorage.setItem('sang-rahiyo-theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('sang-rahiyo-theme', 'light');
    }
  }, [isDark]);

  const bootstrapProfileForUser = async (fbUser: User) => {
    setBootstrapError(null);
    setProfileTimedOut(false);
    try {
      await fbUser.getIdToken();
    } catch {
      // Proceed; Firestore SDK uses cached token if available
    }

    try {
      const profile = await ensureUserProfile(fbUser);
      setCurrentUser(profile);
    } catch (firstErr) {
      // Retry once after short delay in case auth token just propagated after popup sign-in
      await new Promise((r) => window.setTimeout(r, 400));
      try {
        await fbUser.getIdToken(true);
        const profile = await ensureUserProfile(fbUser);
        setCurrentUser(profile);
      } catch (retryErr) {
        setBootstrapError(formatBootstrapErrorMessage(retryErr || firstErr));
      }
    }
  };

  // Auth listener + redirect completion + profile bootstrap (non-blocking authReady so UI never stalls)
  useEffect(() => {
    let active = true;
    const authTimeout = window.setTimeout(() => {
      if (active) setAuthReady(true);
    }, 4500);

    void checkGoogleRedirectResult().then(({ error }) => {
      if (active && error) {
        setAuthRedirectError(error);
      }
    });

    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (!active) return;
      window.clearTimeout(authTimeout);
      setAuthUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        setCurrentUser(null);
        setConversations([]);
        setChatSettingsByConvId({});
        setUnlockedConvIds(new Set());
        setActiveConversationId(null);
        setActiveOtherUser(null);
        setInspectedUserState(null);
        setLockModalState(null);
        setDeleteModalState(null);
        setBootstrapError(null);
        setProfileTimedOut(false);
        void disconnectStreamUser();
        return;
      }

      setAuthRedirectError(null);
      void bootstrapProfileForUser(fbUser);
    });

    return () => {
      active = false;
      window.clearTimeout(authTimeout);
      unsub();
    };
  }, []);

  // Subscribe to Stream real-time presence, typing, and read events
  useEffect(() => {
    return subscribeStreamState(setStreamState);
  }, []);

  // Connect current user to Stream WebSocket once profile is ready
  useEffect(() => {
    if (!authUser || !currentUser) return;
    void connectStreamUser(currentUser);
  }, [authUser, currentUser]);

  // Sync Stream online/offline presence for discoverable & conversation users
  useEffect(() => {
    if (!streamState.connected || !authUser) return;
    const list = Object.values(usersCache);
    if (list.length === 0) return;
    void syncStreamUsersPresence(list);
  }, [streamState.connected, authUser, usersCache]);

  // Show escape hatch if profile bootstrap takes unusually long
  useEffect(() => {
    if (!authUser || currentUser || bootstrapError) {
      setProfileTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setProfileTimedOut(true);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [authUser, currentUser, bootstrapError]);

  // Real-time listeners gated on authenticated user with initialized profile
  const currentUserUid = currentUser?.uid;
  useEffect(() => {
    if (!authUser || !currentUserUid) return;

    const unsubSelf = subscribeUserProfile(authUser.uid, (profile) => {
      if (profile) {
        setCurrentUser(profile);
        setUsersCache((prev) => ({ ...prev, [profile.uid]: profile }));
      }
    });

    const unsubUsers = subscribeDiscoverableUsers((list) => {
      setDiscoverableUsers(list);
      setUsersCache((prev) => {
        const next = { ...prev };
        for (const u of list) {
          next[u.uid] = u;
        }
        return next;
      });
    });

    const unsubConvs = subscribeConversations(
      authUser.uid,
      (convs) => {
        setConversations(convs);
      },
      () => {
        setActionError('Unable to sync your inbox right now.');
      },
    );

    const unsubChatSettings = subscribeUserChatSettings(
      authUser.uid,
      (settings) => {
        setChatSettingsByConvId(settings);
      },
      () => {
        // Ignore transient chat settings sync error
      },
    );

    // Heartbeat presence every 60s while active
    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void updateLastActive(authUser.uid).catch(() => {});
      }
    }, 60_000);

    return () => {
      unsubSelf();
      unsubUsers();
      unsubConvs();
      unsubChatSettings();
      window.clearInterval(heartbeat);
    };
  }, [authUser, currentUserUid]);

  // Fetch profiles of conversation participants not yet in cache
  useEffect(() => {
    if (!authUser || conversations.length === 0) return;

    const missingIds = new Set<string>();
    for (const conv of conversations) {
      for (const uid of conv.participantIds) {
        if (uid !== authUser.uid && !usersCache[uid] && !fetchedUidsRef.current.has(uid)) {
          missingIds.add(uid);
        }
      }
    }

    if (missingIds.size === 0) return;
    missingIds.forEach((uid) => {
      fetchedUidsRef.current.add(uid);
      void getUserProfile(uid)
        .then((profile) => {
          if (profile) {
            setUsersCache((prev) => ({ ...prev, [profile.uid]: profile }));
          }
        })
        .catch(() => {});
    });
  }, [authUser, conversations, usersCache]);

  // Keep activeOtherUser fresh from usersCache
  useEffect(() => {
    if (!activeOtherUser) return;
    const updated = usersCache[activeOtherUser.uid];
    if (updated && updated !== activeOtherUser) {
      setActiveOtherUser(updated);
    }
  }, [usersCache, activeOtherUser]);

  const topConvIdsKey = useMemo(
    () =>
      conversations
        .slice(0, 20)
        .map((c) => c.id)
        .join(','),
    [conversations],
  );

  // Subscribe to current user's member docs for unread state across top conversations
  useEffect(() => {
    if (!authUser || !topConvIdsKey) return;
    const convIds = topConvIdsKey.split(',').filter(Boolean);
    const unsubs = convIds.map((convId) =>
      subscribeConversationMembers(convId, (members) => {
        const mine = members[authUser.uid];
        if (mine) {
          setMyMemberByConvId((prev) => ({ ...prev, [convId]: mine }));
        }
      }),
    );
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authUser, topConvIdsKey]);

  const visibleConversations = useMemo(() => {
    const filtered = conversations.filter(
      (conv) => !isConversationHiddenForUser(conv, chatSettingsByConvId[conv.id]),
    );
    return filtered.sort((a, b) => {
      const aSetting = chatSettingsByConvId[a.id];
      const bSetting = chatSettingsByConvId[b.id];
      const aPinned = Boolean(aSetting?.isPinned);
      const bPinned = Boolean(bSetting?.isPinned);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (aPinned && bPinned) {
        const aPinMs = aSetting?.pinnedAt?.toMillis() ?? aSetting?.updatedAt?.toMillis() ?? 0;
        const bPinMs = bSetting?.pinnedAt?.toMillis() ?? bSetting?.updatedAt?.toMillis() ?? 0;
        if (aPinMs !== bPinMs) return bPinMs - aPinMs;
      }
      const aMs = a.lastMessageAt?.toMillis() ?? a.updatedAt?.toMillis() ?? 0;
      const bMs = b.lastMessageAt?.toMillis() ?? b.updatedAt?.toMillis() ?? 0;
      return bMs - aMs;
    });
  }, [conversations, chatSettingsByConvId]);

  const unreadByConvId = useMemo(() => {
    const map: Record<string, boolean> = {};
    if (!authUser) return map;
    for (const conv of visibleConversations) {
      if (conv.id === activeConversationId) {
        map[conv.id] = false;
      } else {
        map[conv.id] = isConversationUnread(
          conv,
          authUser.uid,
          myMemberByConvId[conv.id]?.lastReadAt,
        );
      }
    }
    return map;
  }, [visibleConversations, authUser, myMemberByConvId, activeConversationId]);

  const openChatWithUserConfirmed = async (other: UserPublicProfile) => {
    if (!currentUser || other.uid === currentUser.uid) return;
    setActionError(null);
    const optimisticConvId = getConversationId(currentUser.uid, other.uid);
    setUsersCache((prev) => ({ ...prev, [other.uid]: other }));
    setIsPreparingThread(true);
    setActiveConversationId(optimisticConvId);
    setActiveOtherUser(other);

    const prep = ensureConversation(currentUser.uid, other.uid).then(async (convId) => {
      if (chatSettingsByConvId[convId]?.isHidden) {
        await unhideConversationForUser(currentUser.uid, convId);
      }
      return convId;
    });
    preparePromiseRef.current = prep;

    try {
      const convId = await prep;
      setActiveConversationId(convId);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Could not open this conversation right now.',
      );
    } finally {
      setIsPreparingThread(false);
    }
  };

  const handleStartChatWithUser = async (other: UserPublicProfile) => {
    if (!currentUser || other.uid === currentUser.uid) return;
    const convId = getConversationId(currentUser.uid, other.uid);
    const setting = chatSettingsByConvId[convId];
    if (setting?.lockHash && !unlockedConvIds.has(convId)) {
      setLockModalState({
        mode: 'unlock',
        convId,
        otherUser: other,
        onUnlocked: () => {
          setUnlockedConvIds((prev) => new Set(prev).add(convId));
          void openChatWithUserConfirmed(other);
        },
      });
      return;
    }
    await openChatWithUserConfirmed(other);
  };

  const openSelectedConversationConfirmed = (
    convId: string,
    otherUid: string,
    other?: UserPublicProfile,
  ) => {
    setActionError(null);
    setIsPreparingThread(false);
    preparePromiseRef.current = Promise.resolve();
    setActiveConversationId(convId);
    if (other) {
      setActiveOtherUser(other);
      return;
    }

    const fallback = makeFallbackProfile(otherUid);
    setActiveOtherUser(fallback);
    if (otherUid) {
      void getUserProfile(otherUid)
        .then((profile) => {
          if (profile) {
            setUsersCache((prev) => ({ ...prev, [profile.uid]: profile }));
            setActiveOtherUser((curr) => (curr?.uid === otherUid ? profile : curr));
          }
        })
        .catch(() => {});
    }
  };

  const handleSelectConversation = (
    convId: string,
    otherUid: string,
    other?: UserPublicProfile,
  ) => {
    const setting = chatSettingsByConvId[convId];
    if (setting?.lockHash && !unlockedConvIds.has(convId)) {
      const targetUser = other || usersCache[otherUid] || makeFallbackProfile(otherUid);
      setLockModalState({
        mode: 'unlock',
        convId,
        otherUser: targetUser,
        onUnlocked: () => {
          setUnlockedConvIds((prev) => new Set(prev).add(convId));
          openSelectedConversationConfirmed(convId, otherUid, other);
        },
      });
      return;
    }
    openSelectedConversationConfirmed(convId, otherUid, other);
  };

  const handleTogglePin = async (convId: string) => {
    if (!currentUser) return;
    setActionError(null);
    const nextPinned = !chatSettingsByConvId[convId]?.isPinned;
    try {
      await preparePromiseRef.current;
      await togglePinConversation(currentUser.uid, convId, nextPinned);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update pinned state.');
    }
  };

  const handleOpenChatLock = (convId: string, otherUser: UserPublicProfile) => {
    const hasLock = Boolean(chatSettingsByConvId[convId]?.lockHash);
    setLockModalState({
      mode: hasLock ? 'manage' : 'set',
      convId,
      otherUser,
    });
  };

  const handleLockChatNow = (convId: string) => {
    setUnlockedConvIds((prev) => {
      const next = new Set(prev);
      next.delete(convId);
      return next;
    });
    if (activeConversationId === convId) {
      setActiveConversationId(null);
      setActiveOtherUser(null);
    }
  };

  const handleRequestDeleteChat = (convId: string, otherUser: UserPublicProfile) => {
    const setting = chatSettingsByConvId[convId];
    if (setting?.lockHash && !unlockedConvIds.has(convId)) {
      setLockModalState({
        mode: 'unlock',
        convId,
        otherUser,
        onUnlocked: () => {
          setUnlockedConvIds((prev) => new Set(prev).add(convId));
          setDeleteModalState({ convId, otherUser });
        },
      });
      return;
    }
    setDeleteModalState({ convId, otherUser });
  };

  const inMobileThread = Boolean(activeConversationId && activeOtherUser);

  let screenContent: React.ReactNode;
  if (!authReady) {
    screenContent = (
      <motion.div
        key="auth-loading"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
        className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-white via-sky-50 to-pink-50 dark:bg-none dark:bg-[#120D10]"
      >
        <div
          aria-hidden="true"
          className="h-7 w-7 rounded-full border-2 border-sky-200 border-t-pink-500 animate-spin"
        />
        <div className="text-sm font-medium text-slate-600 dark:text-stone-400">
          Loading Sang Rahiyo…
        </div>
      </motion.div>
    );
  } else if (!authUser) {
    screenContent = <AuthScreen key="auth-screen" initialError={authRedirectError} />;
  } else if (bootstrapError) {
    screenContent = (
      <motion.div
        key="bootstrap-error"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
        className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-white via-sky-50 to-pink-50 dark:bg-none dark:bg-[#120D10] p-6"
      >
        <div className="max-w-md w-full rounded-2xl border border-sky-100 dark:border-stone-800 bg-white dark:bg-[#1B1418] p-6 space-y-4 text-center">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-stone-50">
            Could not initialize profile
          </h1>
          <p className="text-sm text-slate-600 dark:text-stone-400 break-words">{bootstrapError}</p>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              disabled={isRetryingProfile}
              onClick={() => {
                if (!authUser || isRetryingProfile) return;
                setIsRetryingProfile(true);
                void bootstrapProfileForUser(authUser).finally(() => {
                  setIsRetryingProfile(false);
                });
              }}
              className="rounded-xl bg-pink-600 hover:bg-pink-700 disabled:opacity-60 px-4 py-2 text-sm font-semibold text-white transition-colors cursor-pointer"
            >
              {isRetryingProfile ? 'Retrying…' : 'Try again'}
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => void signOut(auth)}
              className="rounded-xl border border-sky-200 dark:border-stone-700 bg-white dark:bg-[#1B1418] px-4 py-2 text-sm font-medium text-slate-700 dark:text-stone-300 transition-colors cursor-pointer"
            >
              Sign out
            </motion.button>
          </div>
        </div>
      </motion.div>
    );
  } else if (!currentUser) {
    screenContent = (
      <motion.div
        key="account-setup"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
        className="min-h-dvh flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-white via-sky-50 to-pink-50 dark:bg-none dark:bg-[#120D10] p-6 text-center"
      >
        <div
          aria-hidden="true"
          className="h-7 w-7 rounded-full border-2 border-sky-200 border-t-pink-500 animate-spin"
        />
        <div className="text-sm font-medium text-slate-600 dark:text-stone-400">
          Setting up your account…
        </div>
        {profileTimedOut && (
          <div className="flex items-center gap-2 pt-1">
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => window.location.reload()}
              className="rounded-xl bg-pink-600 hover:bg-pink-700 px-4 py-2 text-xs font-semibold text-white transition-colors"
            >
              Retry
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => void signOut(auth)}
              className="rounded-xl border border-sky-200 dark:border-stone-700 bg-white dark:bg-[#1B1418] px-4 py-2 text-xs font-medium text-slate-700 dark:text-stone-300 transition-colors"
            >
              Sign out
            </motion.button>
          </div>
        )}
      </motion.div>
    );
  } else {
    screenContent = (
      <motion.div
        key="chat-shell"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
        className="h-dvh w-full overflow-hidden flex bg-gradient-to-br from-white via-sky-50/40 to-pink-50/40 dark:bg-none dark:bg-[#120D10] text-slate-900 dark:text-stone-50"
      >
        {/* Desktop Slim Icon Navigation Rail */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex flex-col items-center justify-between w-[72px] shrink-0 py-5 border-r border-sky-100 dark:border-stone-800/90 bg-white/95 dark:bg-[#120D10]"
        >
          <div className="flex flex-col items-center gap-6">
            <motion.button
              type="button"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.93 }}
              onClick={() => {
                setActiveConversationId(null);
                setActiveOtherUser(null);
              }}
              title="Sang Rahiyo"
              aria-label="Sang Rahiyo home"
              className="h-10 w-10 rounded-xl bg-gradient-to-br from-sky-100 to-pink-100 dark:from-rose-950/70 dark:to-[#23191E] border border-sky-200/70 dark:border-rose-900/50 flex items-center justify-center text-sm font-semibold tracking-tight text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              SR
            </motion.button>

            <div className="flex flex-col items-center gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={() => {
                  setActiveConversationId(null);
                  setActiveOtherUser(null);
                }}
                aria-label="Messages"
                title="Messages"
                className="h-11 w-11 flex items-center justify-center rounded-xl bg-gradient-to-br from-sky-100 to-pink-100 dark:bg-none dark:bg-rose-950/50 text-pink-700 dark:text-rose-400 transition-colors"
              >
                <MessageCircleHeart className="h-5 w-5" />
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={() => setShowSearchModal(true)}
                aria-label="Search people"
                title="Search people"
                className="h-11 w-11 flex items-center justify-center rounded-xl text-slate-600 dark:text-stone-400 hover:bg-sky-50 dark:hover:bg-[#1E161B] hover:text-slate-900 dark:hover:text-stone-50 transition-colors"
              >
                <Search className="h-5 w-5" />
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                onClick={() => setShowEditProfile(true)}
                aria-label="Edit profile"
                title="Edit profile"
                className="h-11 w-11 flex items-center justify-center rounded-xl text-slate-600 dark:text-stone-400 hover:bg-sky-50 dark:hover:bg-[#1E161B] transition-colors"
              >
                <Avatar src={currentUser.avatarUrl} name={currentUser.displayName} size="xs" />
              </motion.button>
            </div>
          </div>

          <div className="flex flex-col items-center gap-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.9, rotate: 12 }}
              onClick={() => setIsDark((prev) => !prev)}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
              title={isDark ? 'Light mode' : 'Dark mode'}
              className="h-11 w-11 flex items-center justify-center rounded-xl text-slate-600 dark:text-stone-400 hover:bg-sky-50 dark:hover:bg-[#1E161B] transition-colors"
            >
              {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={() => void signOut(auth)}
              aria-label="Sign out"
              title="Sign out"
              className="h-11 w-11 flex items-center justify-center rounded-xl text-slate-600 dark:text-stone-400 hover:bg-pink-50 dark:hover:bg-rose-950/40 hover:text-pink-600 transition-colors"
            >
              <LogOut className="h-5 w-5" />
            </motion.button>
          </div>
        </nav>

        {/* Inbox Rail (hidden on mobile when a thread is active) */}
        <div className={`${inMobileThread ? 'hidden md:flex' : 'flex'} w-full md:w-auto h-full`}>
          <InboxSidebar
            currentUser={currentUser}
            conversations={visibleConversations}
            usersById={usersCache}
            discoverableUsers={discoverableUsers}
            activeConversationId={activeConversationId}
            unreadByConvId={unreadByConvId}
            chatSettingsByConvId={chatSettingsByConvId}
            unlockedConvIds={unlockedConvIds}
            presenceByUid={streamState.presenceByUid}
            typingByConvId={streamState.typingByConvId}
            onSelectConversation={handleSelectConversation}
            onStartChatWithUser={(user) => void handleStartChatWithUser(user)}
            onOpenNewMessage={() => setShowSearchModal(true)}
            onOpenEditProfile={() => setShowEditProfile(true)}
            onOpenNoteModal={() => setShowNoteModal(true)}
            onTogglePin={(convId) => void handleTogglePin(convId)}
            onRequestDeleteChat={handleRequestDeleteChat}
            onOpenChatLock={handleOpenChatLock}
          />
        </div>

        {/* Main Chat Pane */}
        <main className={`${inMobileThread ? 'flex' : 'hidden md:flex'} flex-1 h-full min-w-0 flex-col overflow-hidden`}>
          <AnimatePresence>
            {actionError && (
              <motion.div
                key="action-error"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                role="alert"
                className="px-4 py-2.5 bg-pink-50 dark:bg-rose-950/60 border-b border-pink-200 dark:border-rose-900 text-xs text-pink-800 dark:text-rose-300 flex items-center justify-between gap-2 shrink-0"
              >
                <span className="truncate">{actionError}</span>
                <button
                  type="button"
                  onClick={() => setActionError(null)}
                  className="font-semibold underline shrink-0"
                >
                  Dismiss
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait" initial={false}>
            {activeConversationId && activeOtherUser ? (
              <motion.div
                key={activeConversationId}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                className="flex-1 flex flex-col min-h-0"
              >
                <ChatThread
                  conversationId={activeConversationId}
                  currentUser={currentUser}
                  otherUser={activeOtherUser}
                  isPreparing={isPreparingThread}
                  waitForPreparation={() => preparePromiseRef.current}
                  clearedAtMs={chatSettingsByConvId[activeConversationId]?.clearedAt?.toMillis() ?? 0}
                  isPinned={Boolean(chatSettingsByConvId[activeConversationId]?.isPinned)}
                  hasLock={Boolean(chatSettingsByConvId[activeConversationId]?.lockHash)}
                  otherPresence={streamState.presenceByUid[activeOtherUser.uid]}
                  streamTyping={streamState.typingByConvId[activeConversationId]}
                  streamOtherLastReadMs={
                    streamState.readMsByKey[`${activeConversationId}:${activeOtherUser.uid}`]
                  }
                  onBackMobile={() => {
                    setActiveConversationId(null);
                    setActiveOtherUser(null);
                    setIsPreparingThread(false);
                  }}
                  onInspectOtherUser={(user, threadMessages) =>
                    setInspectedUserState({ user, messages: threadMessages || [] })
                  }
                  onOpenNoteModal={() => setShowNoteModal(true)}
                  onTogglePin={() => void handleTogglePin(activeConversationId)}
                  onOpenChatLock={() => handleOpenChatLock(activeConversationId, activeOtherUser)}
                  onLockNow={() => handleLockChatNow(activeConversationId)}
                  onRequestDeleteChat={() => handleRequestDeleteChat(activeConversationId, activeOtherUser)}
                />
              </motion.div>
            ) : (
              <motion.div
                key="empty-pane"
                initial={{ opacity: 0, scale: 0.99 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.99 }}
                transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-white via-sky-50/70 to-pink-50/70 dark:bg-none dark:bg-[#120D10]"
              >
                <div className="max-w-xs space-y-4 flex flex-col items-center">
                  <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-sky-100 to-pink-100 dark:from-rose-950/60 dark:to-[#23191E] border border-sky-200/70 dark:border-rose-900/50 flex items-center justify-center text-pink-600 dark:text-rose-400 shadow-xs">
                    <MessageCircleHeart className="h-7 w-7" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-stone-50">
                      Send a message
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-stone-400">
                      Choose someone special from your inbox or search by @username to chat on Sang Rahiyo.
                    </p>
                  </div>
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={() => setShowSearchModal(true)}
                    className="inline-flex items-center justify-center rounded-xl bg-pink-600 hover:bg-pink-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors whitespace-nowrap shadow-xs"
                  >
                    New message
                  </motion.button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Mobile Bottom Tab Bar */}
        <AnimatePresence>
          {!inMobileThread && (
            <motion.nav
              key="mobile-bottom-nav"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
              aria-label="Mobile navigation"
              className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 dark:bg-[#120D10]/95 backdrop-blur-md border-t border-sky-100 dark:border-stone-800 grid grid-cols-4 items-center px-2"
            >
              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={() => {
                  setActiveConversationId(null);
                  setActiveOtherUser(null);
                }}
                className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-pink-600 dark:text-rose-400"
              >
                <MessageCircleHeart className="h-5 w-5" />
                <span className="text-[10px] font-medium">Chats</span>
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={() => setShowSearchModal(true)}
                className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-600 dark:text-stone-400"
              >
                <Search className="h-5 w-5" />
                <span className="text-[10px] font-medium">Search</span>
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={() => setShowEditProfile(true)}
                className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-600 dark:text-stone-400"
              >
                <UserIcon className="h-5 w-5" />
                <span className="text-[10px] font-medium">Profile</span>
              </motion.button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={() => setIsDark((prev) => !prev)}
                className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-600 dark:text-stone-400"
              >
                {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
                <span className="text-[10px] font-medium">{isDark ? 'Light' : 'Dark'}</span>
              </motion.button>
            </motion.nav>
          )}
        </AnimatePresence>

        {/* Modals */}
        <AnimatePresence>
          {showEditProfile && (
            <ProfileModal
              key="profile-modal"
              profile={currentUser}
              googlePhotoUrl={authUser.photoURL}
              onClose={() => setShowEditProfile(false)}
            />
          )}

          {showNoteModal && (
            <NoteSongModal
              key="note-song-modal"
              profile={currentUser}
              onClose={() => setShowNoteModal(false)}
            />
          )}

          {showSearchModal && (
            <SearchPeopleModal
              key="search-people-modal"
              currentUid={currentUser.uid}
              initialUsers={discoverableUsers}
              presenceByUid={streamState.presenceByUid}
              onClose={() => setShowSearchModal(false)}
              onSelectUser={(user) => void handleStartChatWithUser(user)}
            />
          )}

          {inspectedUserState && (
            <UserProfileModal
              key="user-profile-modal"
              user={inspectedUserState.user}
              sharedMessages={inspectedUserState.messages}
              isActiveChat={activeOtherUser?.uid === inspectedUserState.user.uid}
              livePresence={streamState.presenceByUid[inspectedUserState.user.uid]}
              onClose={() => setInspectedUserState(null)}
              onStartChat={(user) => void handleStartChatWithUser(user)}
            />
          )}

          {lockModalState && (
            <ChatLockModal
              key={`lock-modal-${lockModalState.convId}`}
              mode={lockModalState.mode}
              otherUser={lockModalState.otherUser}
              existingHash={chatSettingsByConvId[lockModalState.convId]?.lockHash || ''}
              onClose={() => setLockModalState(null)}
              onUnlocked={lockModalState.onUnlocked}
              onSaveHash={async (nextHash) => {
                await preparePromiseRef.current;
                await setConversationLockHash(currentUser.uid, lockModalState.convId, nextHash);
                if (nextHash) {
                  setUnlockedConvIds((prev) => new Set(prev).add(lockModalState.convId));
                } else {
                  setUnlockedConvIds((prev) => {
                    const next = new Set(prev);
                    next.delete(lockModalState.convId);
                    return next;
                  });
                }
              }}
            />
          )}

          {deleteModalState && (
            <DeleteChatModal
              key={`delete-modal-${deleteModalState.convId}`}
              otherUser={deleteModalState.otherUser}
              onClose={() => setDeleteModalState(null)}
              onConfirmDelete={async () => {
                const targetId = deleteModalState.convId;
                await preparePromiseRef.current;
                await deleteConversationForUser(currentUser.uid, targetId);
                setUnlockedConvIds((prev) => {
                  const next = new Set(prev);
                  next.delete(targetId);
                  return next;
                });
                if (activeConversationId === targetId) {
                  setActiveConversationId(null);
                  setActiveOtherUser(null);
                  setIsPreparingThread(false);
                }
              }}
            />
          )}
        </AnimatePresence>
      </motion.div>
    );
  }

  return <AnimatePresence mode="wait">{screenContent}</AnimatePresence>;
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}>
      <ErrorBoundary>
        <ChatAppShell />
      </ErrorBoundary>
    </MotionConfig>
  );
}
