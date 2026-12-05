import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Grid3x3,
  Heart,
  MessageCircleHeart,
  Music,
  Pause,
  Play,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import { backdropVariants, EASE_OUT_EXPO, modalSheetVariants } from '../lib/motion';
import { ActiveAudioHandle, startNoteAudioPlayback } from '../lib/noteAudioPlayback';
import { formatPresenceStatus, isUserOnlineOrActive } from '../lib/validation';
import { StreamPresenceState } from '../services/streamService';
import { Message, UserPublicProfile } from '../types/chat';
import { Avatar } from './Avatar';

interface UserProfileModalProps {
  user: UserPublicProfile;
  sharedMessages?: Message[];
  isActiveChat?: boolean;
  livePresence?: StreamPresenceState;
  onClose: () => void;
  onStartChat: (user: UserPublicProfile) => void;
}

export function UserProfileModal({
  user,
  sharedMessages = [],
  isActiveChat = false,
  livePresence,
  onClose,
  onStartChat,
}: UserProfileModalProps) {
  const active = isUserOnlineOrActive(user.lastActiveAt, livePresence);
  const statusText = formatPresenceStatus(user.lastActiveAt, livePresence);
  const [isPlaying, setIsPlaying] = useState(false);
  const [copiedHandle, setCopiedHandle] = useState(false);
  const [activeTab, setActiveTab] = useState<'highlights' | 'about'>('highlights');
  const audioHandleRef = useRef<ActiveAudioHandle | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      audioHandleRef.current?.stop();
      audioHandleRef.current = null;
    };
  }, [onClose]);

  const togglePlay = () => {
    const url = user.noteSongPreviewUrl;
    if (!url) return;
    if (isPlaying && audioHandleRef.current) {
      audioHandleRef.current.stop();
      audioHandleRef.current = null;
      setIsPlaying(false);
      return;
    }
    audioHandleRef.current?.stop();
    audioHandleRef.current = null;
    setIsPlaying(true);

    void startNoteAudioPlayback(user, {
      onEnded: () => {
        audioHandleRef.current = null;
        setIsPlaying(false);
      },
    }).then((handle) => {
      if (handle) {
        audioHandleRef.current = handle;
      } else {
        setIsPlaying(false);
      }
    });
  };

  const handleCopyUsername = async () => {
    try {
      await navigator.clipboard.writeText(`@${user.username}`);
      setCopiedHandle(true);
      window.setTimeout(() => setCopiedHandle(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const stats = useMemo(() => {
    const nonDeleted = sharedMessages.filter((m) => !m.isDeleted);
    const hearts = nonDeleted.filter((m) => m.likedBy.length > 0 || m.type === 'heart');
    const joinedLabel = user.createdAt
      ? user.createdAt.toDate().toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
      : 'Member';
    return {
      messageCount: nonDeleted.length,
      heartCount: hearts.length,
      joinedLabel,
      highlights: hearts.slice(-9).reverse(),
    };
  }, [sharedMessages, user.createdAt]);

  return (
    <motion.div
      variants={backdropVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="view-user-profile-title"
    >
      <motion.div
        variants={modalSheetVariants}
        className="w-full h-dvh sm:h-auto sm:max-h-[90dvh] sm:max-w-[430px] flex flex-col bg-white dark:bg-[#120D10] sm:rounded-2xl sm:border sm:border-sky-100 dark:sm:border-stone-800 overflow-hidden shadow-xl"
      >
        {/* Instagram-style Top Header Bar */}
        <header className="px-4 py-3 border-b border-sky-100 dark:border-stone-800/90 flex items-center justify-between gap-3 shrink-0 bg-white/95 dark:bg-[#120D10]/95">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="min-h-[40px] min-w-[40px] -ml-1.5 flex items-center justify-center rounded-full text-slate-800 dark:text-stone-100 hover:bg-sky-50 dark:hover:bg-[#1E161B] transition-colors"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2
              id="view-user-profile-title"
              className="text-base font-bold tracking-tight text-slate-900 dark:text-stone-50 truncate"
            >
              {user.username}
            </h2>
          </div>

          <span
            className={`text-xs shrink-0 ${
              active
                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                : 'text-slate-500 dark:text-stone-400'
            }`}
          >
            {statusText}
          </span>
        </header>

        {/* Scrollable Instagram Profile Body */}
        <div className="flex-1 overflow-y-auto smooth-scroll">
          <div className="px-5 pt-6 pb-4 space-y-4">
            {/* Avatar + 3-Column Stats Row */}
            <div className="flex items-center gap-5">
              <div className="relative shrink-0 pt-2">
                {(user.note || user.noteSongTitle) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (user.noteSongPreviewUrl) togglePlay();
                    }}
                    className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-10 max-w-[110px] inline-flex items-center gap-1 rounded-2xl bg-white dark:bg-[#23191E] border border-pink-200 dark:border-rose-900/70 px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-stone-100 shadow-sm"
                  >
                    {user.noteSongTitle && (
                      isPlaying ? (
                        <Pause className="h-2.5 w-2.5 text-pink-600 dark:text-rose-400 shrink-0" />
                      ) : (
                        <Music className="h-2.5 w-2.5 text-pink-600 dark:text-rose-400 shrink-0" />
                      )
                    )}
                    <span className="truncate">{user.note || user.noteSongTitle}</span>
                  </button>
                )}

                <Avatar
                  src={user.avatarUrl}
                  name={user.displayName}
                  size="xl"
                  hasRing={Boolean(user.note || user.noteSongTitle)}
                  isActive={active}
                />
              </div>

              <div className="flex-1 grid grid-cols-3 gap-2 text-center">
                <div className="py-1">
                  <p className="font-mono-tabular text-base font-bold text-slate-900 dark:text-stone-50">
                    {stats.messageCount}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-stone-400">Messages</p>
                </div>
                <div className="py-1">
                  <p className="font-mono-tabular text-base font-bold text-slate-900 dark:text-stone-50">
                    {stats.heartCount}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-stone-400">Hearts</p>
                </div>
                <div className="py-1">
                  <p className="font-mono-tabular text-base font-bold text-slate-900 dark:text-stone-50 truncate">
                    {stats.joinedLabel}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-stone-400">Joined</p>
                </div>
              </div>
            </div>

            {/* Name, Bio & Song Attachment */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold text-slate-900 dark:text-stone-50">
                  {user.displayName}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-stone-600">·</span>
                <span className="text-xs text-slate-500 dark:text-stone-400">@{user.username}</span>
              </div>
              <p className="text-sm text-slate-700 dark:text-stone-300 leading-relaxed whitespace-pre-wrap">
                {user.bio || 'No bio added yet.'}
              </p>
            </div>

            {user.noteSongTitle && (
              <div className="flex items-center gap-3 rounded-xl bg-gradient-to-r from-sky-50 to-pink-50 dark:bg-none dark:bg-[#1B1418] border border-sky-100 dark:border-stone-800 px-3 py-2.5">
                {user.noteSongArtworkUrl ? (
                  <img
                    src={user.noteSongArtworkUrl}
                    alt={user.noteSongTitle}
                    referrerPolicy="no-referrer"
                    className="h-9 w-9 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <div className="h-9 w-9 rounded-lg bg-pink-100 dark:bg-rose-950/50 flex items-center justify-center text-pink-600 dark:text-rose-400 shrink-0">
                    <Music className="h-4 w-4" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-stone-100 truncate">
                    {user.noteSongTitle}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                    {user.noteSongArtist || 'Profile song'}
                  </p>
                </div>
                {user.noteSongPreviewUrl && (
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={isPlaying ? 'Pause song preview' : 'Play song preview'}
                    className="h-8 w-8 rounded-full bg-pink-600 hover:bg-pink-700 text-white flex items-center justify-center shrink-0 transition-colors"
                  >
                    {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
                  </button>
                )}
              </div>
            )}

            {/* Instagram 2-Button Action Bar */}
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (!isActiveChat) {
                    onStartChat(user);
                  }
                  onClose();
                }}
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
              >
                <MessageCircleHeart className="h-4 w-4" />
                <span>{isActiveChat ? 'Back to chat' : 'Message'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyUsername()}
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-[#1E161B] dark:hover:bg-[#281E24] border border-sky-200/70 dark:border-stone-800 text-slate-800 dark:text-stone-100 text-sm font-semibold transition-colors whitespace-nowrap"
              >
                {copiedHandle ? <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> : <Copy className="h-4 w-4" />}
                <span>{copiedHandle ? 'Copied' : 'Copy handle'}</span>
              </button>
            </div>
          </div>

          {/* Instagram Tab Switcher */}
          <div className="grid grid-cols-2 border-t border-sky-100 dark:border-stone-800 relative">
            <button
              type="button"
              onClick={() => setActiveTab('highlights')}
              aria-label="Shared highlights"
              className={`relative min-h-[44px] flex items-center justify-center gap-2 text-xs font-semibold transition-colors ${
                activeTab === 'highlights'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-stone-300'
              }`}
            >
              <Grid3x3 className="h-4 w-4" />
              <span>Highlights</span>
              {activeTab === 'highlights' && (
                <motion.span
                  layoutId="user-profile-tab-indicator"
                  transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-pink-600"
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('about')}
              aria-label="Profile details"
              className={`relative min-h-[44px] flex items-center justify-center gap-2 text-xs font-semibold transition-colors ${
                activeTab === 'about'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-stone-300'
              }`}
            >
              <UserIcon className="h-4 w-4" />
              <span>About</span>
              {activeTab === 'about' && (
                <motion.span
                  layoutId="user-profile-tab-indicator"
                  transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                  className="absolute bottom-0 left-0 right-0 h-0.5 bg-pink-600"
                />
              )}
            </button>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            {activeTab === 'highlights' ? (
              <motion.div
                key="tab-highlights"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
              >
                {stats.highlights.length === 0 ? (
                  <div className="px-6 py-12 text-center space-y-2">
                    <div className="mx-auto h-12 w-12 rounded-full border-2 border-sky-200 dark:border-stone-700 flex items-center justify-center text-pink-500 dark:text-rose-400">
                      <Heart className="h-5 w-5" />
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                      No shared highlights yet
                    </p>
                    <p className="text-xs text-slate-500 dark:text-stone-400 max-w-[230px] mx-auto">
                      Double-tap messages or send a heart in your chat with @{user.username} to save moments here.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-0.5 bg-sky-100/70 dark:bg-stone-800/70 p-0.5">
                    {stats.highlights.map((item) => (
                      <div
                        key={item.id}
                        className="aspect-square bg-gradient-to-br from-white via-sky-50/70 to-pink-50/70 dark:bg-none dark:bg-[#1B1418] p-2.5 flex flex-col justify-between overflow-hidden"
                      >
                        <div className="flex items-center justify-between text-[10px] text-pink-600 dark:text-rose-400">
                          {item.type === 'ai' ? (
                            <Sparkles className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                          ) : (
                            <Heart className="h-3 w-3 fill-pink-500 text-pink-500" />
                          )}
                          {item.createdAt && (
                            <span className="font-mono-tabular text-slate-400">
                              {item.createdAt.toDate().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-800 dark:text-stone-200 line-clamp-4 leading-snug break-words">
                          {item.text}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="tab-about"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                className="p-5 space-y-4 text-sm"
              >
                <div className="flex items-center justify-between py-2 border-b border-sky-100/80 dark:border-stone-800/80">
                  <span className="text-slate-500 dark:text-stone-400">Display name</span>
                  <span className="font-medium text-slate-900 dark:text-stone-100">{user.displayName}</span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-sky-100/80 dark:border-stone-800/80">
                  <span className="text-slate-500 dark:text-stone-400">Handle</span>
                  <span className="font-medium text-slate-900 dark:text-stone-100">@{user.username}</span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-sky-100/80 dark:border-stone-800/80">
                  <span className="text-slate-500 dark:text-stone-400">Activity</span>
                  <span
                    className={`font-medium ${
                      active
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-900 dark:text-stone-100'
                    }`}
                  >
                    {statusText}
                  </span>
                </div>
                {user.note && (
                  <div className="flex items-start justify-between gap-4 py-2 border-b border-sky-100/80 dark:border-stone-800/80">
                    <span className="text-slate-500 dark:text-stone-400 shrink-0">Current note</span>
                    <span className="font-medium text-slate-900 dark:text-stone-100 text-right">
                      “{user.note}”
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between py-2">
                  <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-stone-400">
                    <Calendar className="h-3.5 w-3.5" />
                    <span>Date joined</span>
                  </span>
                  <span className="font-medium text-slate-900 dark:text-stone-100">
                    {user.createdAt
                      ? user.createdAt.toDate().toLocaleDateString(undefined, {
                          month: 'long',
                          day: 'numeric',
                          year: 'numeric',
                        })
                      : 'Sang Rahiyo member'}
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  );
}
