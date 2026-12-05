import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Heart,
  KeyRound,
  Lock,
  MoreVertical,
  Music,
  Pause,
  Pin,
  PinOff,
  Play,
  Search,
  SquarePen,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { bannerSlideVariants, EASE_OUT_EXPO, popoverDownVariants } from '../lib/motion';
import { ActiveAudioHandle, startNoteAudioPlayback } from '../lib/noteAudioPlayback';
import { formatRelativeTime, isUserOnlineOrActive } from '../lib/validation';
import { searchUsers } from '../services/chatService';
import { StreamPresenceState, StreamTypingState } from '../services/streamService';
import { Conversation, UserChatSetting, UserPublicProfile } from '../types/chat';
import { Avatar } from './Avatar';

interface InboxSidebarProps {
  currentUser: UserPublicProfile;
  conversations: Conversation[];
  usersById: Record<string, UserPublicProfile>;
  discoverableUsers: UserPublicProfile[];
  activeConversationId: string | null;
  unreadByConvId: Record<string, boolean>;
  chatSettingsByConvId: Record<string, UserChatSetting>;
  unlockedConvIds: Set<string>;
  presenceByUid?: Record<string, StreamPresenceState>;
  typingByConvId?: Record<string, StreamTypingState>;
  onSelectConversation: (conversationId: string, otherUid: string, otherUser?: UserPublicProfile) => void;
  onStartChatWithUser: (user: UserPublicProfile) => void;
  onOpenNewMessage: () => void;
  onOpenEditProfile: () => void;
  onOpenNoteModal: () => void;
  onTogglePin: (conversationId: string) => void;
  onRequestDeleteChat: (conversationId: string, otherUser: UserPublicProfile) => void;
  onOpenChatLock: (conversationId: string, otherUser: UserPublicProfile) => void;
}

export function InboxSidebar({
  currentUser,
  conversations,
  usersById,
  discoverableUsers,
  activeConversationId,
  unreadByConvId,
  chatSettingsByConvId,
  unlockedConvIds,
  presenceByUid = {},
  typingByConvId = {},
  onSelectConversation,
  onStartChatWithUser,
  onOpenNewMessage,
  onOpenEditProfile,
  onOpenNoteModal,
  onTogglePin,
  onRequestDeleteChat,
  onOpenChatLock,
}: InboxSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserPublicProfile[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [menuConvId, setMenuConvId] = useState<string | null>(null);

  const [playingNoteUid, setPlayingNoteUid] = useState<string | null>(null);
  const audioHandleRef = useRef<ActiveAudioHandle | null>(null);

  useEffect(() => {
    if (!menuConvId) return;
    const handleOutside = () => setMenuConvId(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuConvId(null);
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuConvId]);

  useEffect(() => {
    return () => {
      audioHandleRef.current?.stop();
      audioHandleRef.current = null;
    };
  }, []);

  const isFiltering = searchQuery.trim().length > 0;

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    let active = true;
    const timer = window.setTimeout(() => {
      setIsSearching(true);
      void searchUsers(q, currentUser.uid)
        .then((found) => {
          if (active) setSearchResults(found);
        })
        .catch(() => {
          // Ignore transient query errors
        })
        .finally(() => {
          if (active) setIsSearching(false);
        });
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [searchQuery, currentUser.uid]);

  const notesUsers = useMemo(() => {
    return discoverableUsers
      .filter(
        (u) =>
          u.uid !== currentUser.uid &&
          (u.note ||
            u.noteSongTitle ||
            isUserOnlineOrActive(u.lastActiveAt, presenceByUid[u.uid])),
      )
      .slice(0, 12);
  }, [discoverableUsers, currentUser.uid, presenceByUid]);

  const toggleNoteAudio = (person: UserPublicProfile) => {
    const url = person.noteSongPreviewUrl;
    if (!url) return;

    if (playingNoteUid === person.uid && audioHandleRef.current) {
      audioHandleRef.current.stop();
      audioHandleRef.current = null;
      setPlayingNoteUid(null);
      return;
    }

    audioHandleRef.current?.stop();
    audioHandleRef.current = null;
    setPlayingNoteUid(person.uid);

    void startNoteAudioPlayback(person, {
      onEnded: () => {
        audioHandleRef.current = null;
        setPlayingNoteUid(null);
      },
    }).then((handle) => {
      if (handle) {
        audioHandleRef.current = handle;
      } else {
        setPlayingNoteUid(null);
      }
    });
  };

  const stopNoteAudio = () => {
    audioHandleRef.current?.stop();
    audioHandleRef.current = null;
    setPlayingNoteUid(null);
  };

  const playingPerson = useMemo(() => {
    if (!playingNoteUid) return null;
    if (playingNoteUid === currentUser.uid) return currentUser;
    return notesUsers.find((u) => u.uid === playingNoteUid) || usersById[playingNoteUid] || null;
  }, [playingNoteUid, currentUser, notesUsers, usersById]);

  return (
    <aside className="flex flex-col h-full w-full md:w-[340px] lg:w-[376px] shrink-0 border-r border-sky-100 dark:border-stone-800/90 bg-white/95 dark:bg-[#120D10]">
      {/* Header */}
      <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onOpenEditProfile}
          className="flex items-center gap-2.5 min-w-0 text-left group"
          title="Edit profile"
        >
          <Avatar src={currentUser.avatarUrl} name={currentUser.displayName} size="sm" />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-stone-50 truncate group-hover:text-pink-600 dark:group-hover:text-rose-400 transition-colors">
              @{currentUser.username}
            </h1>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={onOpenNoteModal}
            aria-label="Share song note"
            title="Share note & iTunes song"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-700 dark:text-stone-200 hover:bg-pink-50 dark:hover:bg-rose-950/40 hover:text-pink-600 dark:hover:text-rose-400 transition-colors"
          >
            <Music className="h-5 w-5" />
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={onOpenNewMessage}
            aria-label="New message"
            title="New message"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-rose-950/40 hover:text-pink-600 dark:hover:text-rose-400 transition-colors"
          >
            <SquarePen className="h-5 w-5" />
          </motion.button>
        </div>
      </div>

      {/* Inline Search */}
      <div className="px-4 pb-3">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-sky-600 dark:text-stone-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by @username…"
            className="w-full rounded-xl bg-sky-50/75 border border-sky-200/70 dark:border-transparent dark:bg-[#1E161B] pl-10 pr-9 py-2.5 text-sm text-slate-900 dark:text-stone-50 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-stone-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Notes & iTunes Music Strip */}
      <AnimatePresence initial={false}>
        {!isFiltering && (
          <motion.div
            key="notes-strip"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
            className="px-4 pb-3 border-b border-sky-100/80 dark:border-stone-800/70 space-y-2"
          >
            <div className="flex items-start gap-4 overflow-x-auto no-scrollbar scroll-smooth pt-3 pb-1">
            {/* Self Note Tile */}
            <div className="flex flex-col items-center gap-1.5 w-[72px] shrink-0 relative">
              {(currentUser.note || currentUser.noteSongTitle) && (
                <button
                  type="button"
                  onClick={() =>
                    currentUser.noteSongPreviewUrl
                      ? toggleNoteAudio(currentUser)
                      : onOpenNoteModal()
                  }
                  title={
                    currentUser.noteSongTitle
                      ? `${currentUser.noteSongTitle} · ${currentUser.noteSongArtist || ''}`
                      : currentUser.note
                  }
                  className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-10 max-w-[92px] inline-flex items-center gap-1 rounded-xl bg-pink-50 dark:bg-rose-950/90 border border-pink-200 dark:border-rose-800 px-2 py-0.5 text-[10px] font-medium text-pink-800 dark:text-rose-200 shadow-xs hover:bg-pink-100 transition-colors"
                >
                  {currentUser.noteSongTitle && (
                    playingNoteUid === currentUser.uid ? (
                      <Volume2 className="h-2.5 w-2.5 shrink-0 text-pink-600 dark:text-rose-300" />
                    ) : (
                      <Music className="h-2.5 w-2.5 shrink-0 text-pink-600 dark:text-rose-300" />
                    )
                  )}
                  <span className="truncate">
                    {currentUser.noteSongTitle || currentUser.note}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenNoteModal}
                className="flex flex-col items-center gap-1.5 w-full group"
              >
                <Avatar
                  src={currentUser.avatarUrl}
                  name={currentUser.displayName}
                  size="lg"
                  hasRing={Boolean(currentUser.note || currentUser.noteSongTitle)}
                />
                <span className="text-[11px] text-slate-500 dark:text-stone-400 truncate w-full text-center group-hover:text-slate-900 dark:group-hover:text-stone-100">
                  {currentUser.note || currentUser.noteSongTitle ? 'Edit note' : 'Add note'}
                </span>
              </button>
            </div>

            {notesUsers.map((person) => {
              const hasSong = Boolean(person.noteSongTitle);
              const isPlaying = playingNoteUid === person.uid;
              return (
                <div
                  key={person.uid}
                  className="flex flex-col items-center gap-1.5 w-[72px] shrink-0 relative"
                >
                  {(person.note || hasSong) && (
                    <button
                      type="button"
                      onClick={() =>
                        person.noteSongPreviewUrl
                          ? toggleNoteAudio(person)
                          : onStartChatWithUser(person)
                      }
                      title={
                        hasSong
                          ? `${person.noteSongTitle} — ${person.noteSongArtist || ''}${person.note ? ` (${person.note})` : ''}`
                          : person.note
                      }
                      className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-10 max-w-[92px] inline-flex items-center gap-1 rounded-xl bg-white dark:bg-[#23191E] border border-sky-200 dark:border-rose-900/70 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:text-stone-200 shadow-xs hover:bg-sky-50 transition-colors"
                    >
                      {hasSong && (
                        isPlaying ? (
                          <Pause className="h-2.5 w-2.5 shrink-0 text-pink-600 dark:text-rose-400" />
                        ) : (
                          <Play className="h-2.5 w-2.5 shrink-0 text-pink-600 dark:text-rose-400" />
                        )
                      )}
                      <span className="truncate">
                        {person.noteSongTitle || person.note}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onStartChatWithUser(person)}
                    className="flex flex-col items-center gap-1.5 w-full group"
                  >
                    <Avatar
                      src={person.avatarUrl}
                      name={person.displayName}
                      size="lg"
                      hasRing={Boolean(person.note || hasSong)}
                      isActive={isUserOnlineOrActive(person.lastActiveAt, presenceByUid[person.uid])}
                    />
                    <span className="text-[11px] text-slate-600 dark:text-stone-300 truncate w-full text-center group-hover:text-slate-900 dark:group-hover:text-white">
                      {person.displayName.split(' ')[0]}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Mini Now-Playing Note Bar */}
          <AnimatePresence>
            {playingPerson?.noteSongTitle && (
              <motion.div
                key={`now-playing-${playingPerson.uid}`}
                variants={bannerSlideVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-sky-50 to-pink-50 dark:bg-none dark:bg-[#1E161B] border border-pink-100 dark:border-stone-800 px-3 py-2"
              >
                {playingPerson.noteSongArtworkUrl ? (
                  <img
                    src={playingPerson.noteSongArtworkUrl}
                    alt={playingPerson.noteSongTitle}
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <div className="h-8 w-8 rounded-lg bg-pink-100 dark:bg-rose-950/60 flex items-center justify-center text-pink-600 shrink-0">
                    <Music className="h-4 w-4" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-stone-50 truncate">
                    {playingPerson.noteSongTitle}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                    {playingPerson.noteSongArtist || playingPerson.displayName}
                    {playingPerson.note ? ` · “${playingPerson.note}”` : ''}
                  </p>
                </div>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  onClick={stopNoteAudio}
                  aria-label="Stop music preview"
                  className="h-7 w-7 rounded-full bg-pink-600 hover:bg-pink-700 text-white flex items-center justify-center shrink-0 transition-colors"
                >
                  <Pause className="h-3.5 w-3.5" />
                </motion.button>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Search Results OR Conversations List */}
      <div className="flex-1 overflow-y-auto smooth-scroll pb-20 md:pb-4">
        <AnimatePresence mode="wait" initial={false}>
          {isFiltering ? (
            <motion.div
              key="inbox-search-results"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
            >
              <div className="px-5 py-2.5 text-xs font-medium text-slate-500 dark:text-stone-400">
                {isSearching ? 'Searching accounts…' : `People matching “${searchQuery.trim()}”`}
              </div>
              {!isSearching && searchResults.length === 0 ? (
                <div className="px-6 py-10 text-center space-y-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-stone-100">No people found</p>
                  <p className="text-xs text-slate-500 dark:text-stone-400">
                    Check the @username spelling or search by display name.
                  </p>
                </div>
              ) : (
                searchResults.map((person) => (
                  <button
                    key={person.uid}
                    type="button"
                    onClick={() => {
                      onStartChatWithUser(person);
                      setSearchQuery('');
                    }}
                    className="w-full flex items-center gap-3.5 px-5 py-3 text-left hover:bg-sky-50/70 dark:hover:bg-[#1E161B] active:scale-[0.99] transition-[background-color,transform] duration-150"
                  >
                    <Avatar
                      src={person.avatarUrl}
                      name={person.displayName}
                      size="md"
                      isActive={isUserOnlineOrActive(person.lastActiveAt, presenceByUid[person.uid])}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-stone-50 truncate">
                        {person.displayName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-stone-400 truncate">
                        @{person.username}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-pink-600 dark:text-rose-400 shrink-0">
                      Message
                    </span>
                  </button>
                ))
              )}
            </motion.div>
          ) : (
            <motion.div
              key="inbox-conversations-list"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
            >
            <div className="px-5 py-3 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                Messages
              </span>
              <span className="font-mono-tabular text-xs text-slate-400">
                {conversations.length}
              </span>
            </div>

            {conversations.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-4">
                <div className="mx-auto h-12 w-12 rounded-full bg-gradient-to-br from-sky-100 to-pink-100 dark:bg-none dark:bg-rose-950/50 flex items-center justify-center text-pink-600 dark:text-rose-400">
                  <Heart className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                    No messages yet
                  </p>
                  <p className="text-xs text-slate-500 dark:text-stone-400 max-w-[230px] mx-auto">
                    Find someone by @username to start a private conversation.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenNewMessage}
                  className="inline-flex items-center justify-center rounded-xl bg-pink-600 hover:bg-pink-700 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap"
                >
                  Find people
                </button>
              </div>
            ) : (
              conversations.map((conv) => {
                const otherUid = conv.participantIds.find((id) => id !== currentUser.uid) || '';
                const otherUser = usersById[otherUid];
                const resolvedOtherUser: UserPublicProfile = otherUser || {
                  uid: otherUid,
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
                const isSelected = conv.id === activeConversationId;
                const isUnread = unreadByConvId[conv.id] || false;
                const setting = chatSettingsByConvId[conv.id];
                const isPinned = Boolean(setting?.isPinned);
                const isLocked = Boolean(setting?.lockHash);
                const isSessionUnlocked = unlockedConvIds.has(conv.id);
                const hidePreviewForLock = isLocked && !isSessionUnlocked;
                const isOtherTypingInRow =
                  !hidePreviewForLock && Boolean(typingByConvId[conv.id]?.uid === otherUid);
                const isMenuOpen = menuConvId === conv.id;

                const displayName = resolvedOtherUser.displayName;
                const preview = hidePreviewForLock
                  ? 'Locked chat · Tap to unlock'
                  : isOtherTypingInRow
                    ? 'Typing…'
                    : conv.lastMessageText
                      ? `${conv.lastMessageSenderId === currentUser.uid ? 'You: ' : ''}${conv.lastMessageText}`
                      : 'Started a conversation';

                return (
                  <div
                    key={conv.id}
                    className={`relative group flex items-center transition-colors duration-150 ${
                      isSelected
                        ? 'bg-gradient-to-r from-sky-50 to-pink-50 dark:bg-none dark:bg-[#1E161B]'
                        : 'hover:bg-sky-50/50 dark:hover:bg-[#181216]'
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="inbox-active-indicator"
                        transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-pink-500 dark:bg-rose-400"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conv.id, otherUid, otherUser)}
                      className="flex-1 min-w-0 flex items-center gap-3.5 pl-5 pr-2 py-3 text-left active:scale-[0.99] transition-transform duration-150"
                    >
                      <Avatar
                        src={otherUser?.avatarUrl}
                        name={displayName}
                        size="md"
                        hasRing={Boolean(otherUser?.note || otherUser?.noteSongTitle)}
                        isActive={isUserOnlineOrActive(otherUser?.lastActiveAt, presenceByUid[otherUid])}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p
                              className={`text-sm truncate ${
                                isUnread
                                  ? 'font-bold text-slate-900 dark:text-white'
                                  : 'font-medium text-slate-900 dark:text-stone-100'
                              }`}
                            >
                              {displayName}
                            </p>
                            {isLocked && (
                              <Lock
                                className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0"
                                aria-label="Locked chat"
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isPinned && (
                              <Pin
                                className="h-3 w-3 text-pink-500 dark:text-rose-400 shrink-0"
                                aria-label="Pinned chat"
                              />
                            )}
                            <span className="font-mono-tabular text-[11px] text-slate-400">
                              {formatRelativeTime(conv.lastMessageAt)}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <p
                            className={`text-xs truncate ${
                              hidePreviewForLock
                                ? 'italic text-slate-500 dark:text-stone-400'
                                : isOtherTypingInRow
                                  ? 'font-medium text-pink-600 dark:text-rose-400'
                                  : isUnread
                                    ? 'font-semibold text-slate-900 dark:text-stone-100'
                                    : 'text-slate-500 dark:text-stone-400'
                            }`}
                          >
                            {preview}
                          </p>
                          {isUnread && !hidePreviewForLock && (
                            <span
                              aria-label="Unread message"
                              className="h-2 w-2 rounded-full bg-pink-500 shrink-0"
                            />
                          )}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuConvId((curr) => (curr === conv.id ? null : conv.id));
                      }}
                      aria-label={`Chat options for ${displayName}`}
                      aria-expanded={isMenuOpen}
                      className="mr-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-stone-200 hover:bg-sky-100/70 dark:hover:bg-stone-800 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>

                    <AnimatePresence>
                      {isMenuOpen && (
                        <motion.div
                          key={`conv-menu-${conv.id}`}
                          variants={popoverDownVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          onClick={(e) => e.stopPropagation()}
                          role="menu"
                          className="absolute right-3 top-12 z-30 w-48 origin-top-right rounded-xl bg-white dark:bg-[#1B1418] border border-sky-100 dark:border-stone-800 shadow-lg py-1.5 text-xs"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuConvId(null);
                              onTogglePin(conv.id);
                            }}
                            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors"
                          >
                            {isPinned ? <PinOff className="h-3.5 w-3.5 text-pink-600" /> : <Pin className="h-3.5 w-3.5 text-sky-600" />}
                            <span>{isPinned ? 'Unpin chat' : 'Pin chat'}</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuConvId(null);
                              onOpenChatLock(conv.id, resolvedOtherUser);
                            }}
                            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors"
                          >
                            <KeyRound className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                            <span>{isLocked ? 'Manage chat password' : 'Set chat password'}</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuConvId(null);
                              onRequestDeleteChat(conv.id, resolvedOtherUser);
                            }}
                            className="w-full px-3.5 py-2 text-left flex items-center gap-2.5 text-pink-600 dark:text-rose-400 hover:bg-pink-50 dark:hover:bg-rose-950/40 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete chat</span>
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })
            )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </aside>
  );
}
