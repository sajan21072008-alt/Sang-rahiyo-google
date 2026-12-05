import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ChevronDown,
  Compass,
  ExternalLink,
  Globe,
  Heart,
  Info,
  KeyRound,
  Lock,
  MoreVertical,
  Music,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  Reply,
  Send,
  Sparkles,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  bannerSlideVariants,
  EASE_OUT_EXPO,
  popoverDownVariants,
  popoverUpVariants,
} from '../lib/motion';
import { ActiveAudioHandle, startNoteAudioPlayback } from '../lib/noteAudioPlayback';
import {
  formatMessageClock,
  formatPresenceStatus,
  isUserOnlineOrActive,
  MAX_MESSAGE_TEXT,
  MAX_REPLY_PREVIEW,
  truncateText,
} from '../lib/validation';
import {
  askChatAi,
  ChatAiMode,
  createMessageId,
  FirecrawlLinkSummary,
  isMemberTyping,
  markConversationRead,
  sendMessage,
  subscribeConversationMembers,
  subscribeMessages,
  summarizeChatLink,
  toggleMessageLike,
  unsendMessage,
  updateTypingStatus,
} from '../services/chatService';
import {
  ensureAndWatchStreamChannel,
  markStreamChannelRead,
  mirrorStreamMessage,
  sendStreamTypingStart,
  sendStreamTypingStop,
  StreamPresenceState,
  StreamTypingState,
} from '../services/streamService';
import { ConversationMember, Message, MessageType, UserPublicProfile } from '../types/chat';
import { Avatar } from './Avatar';

function extractFirstPublicUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>()]+/i);
  if (!match?.[0]) return null;
  const cleaned = match[0].replace(/[.,!?;:'")]+$/, '');
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function parseFriendlyError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed.error) return parsed.error;
  } catch {
    // Plain string error
  }
  return raw || fallback;
}

interface ChatThreadProps {
  conversationId: string;
  currentUser: UserPublicProfile;
  otherUser: UserPublicProfile;
  isPreparing?: boolean;
  waitForPreparation?: () => Promise<unknown>;
  clearedAtMs?: number;
  isPinned?: boolean;
  hasLock?: boolean;
  otherPresence?: StreamPresenceState;
  streamTyping?: StreamTypingState;
  streamOtherLastReadMs?: number;
  onBackMobile: () => void;
  onInspectOtherUser: (user: UserPublicProfile, threadMessages?: Message[]) => void;
  onOpenNoteModal?: () => void;
  onTogglePin?: () => void;
  onOpenChatLock?: () => void;
  onLockNow?: () => void;
  onRequestDeleteChat?: () => void;
}

export function ChatThread({
  conversationId,
  currentUser,
  otherUser,
  isPreparing = false,
  waitForPreparation,
  clearedAtMs = 0,
  isPinned = false,
  hasLock = false,
  otherPresence,
  streamTyping,
  streamOtherLastReadMs,
  onBackMobile,
  onInspectOtherUser,
  onOpenNoteModal,
  onTogglePin,
  onOpenChatLock,
  onLockNow,
  onRequestDeleteChat,
}: ChatThreadProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [pendingMessages, setPendingMessages] = useState<Message[]>([]);
  const [members, setMembers] = useState<Record<string, ConversationMember>>({});
  const [draft, setDraft] = useState('');
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [sendError, setSendError] = useState<string | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [selectedAiMode, setSelectedAiMode] = useState<ChatAiMode | null>(null);
  const [showAiPlusMenu, setShowAiPlusMenu] = useState(false);
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [linkPreviewsByMsgId, setLinkPreviewsByMsgId] = useState<
    Record<string, FirecrawlLinkSummary>
  >({});
  const [loadingPreviewMsgId, setLoadingPreviewMsgId] = useState<string | null>(null);
  const [previewErrorByMsgId, setPreviewErrorByMsgId] = useState<Record<string, string>>({});
  const [hasInitialBatchLoaded, setHasInitialBatchLoaded] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const endRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const audioHandleRef = useRef<ActiveAudioHandle | null>(null);
  const [isPlayingOtherSong, setIsPlayingOtherSong] = useState(false);
  const lastTypingPingRef = useRef<number>(0);
  const hasInitialScrolledRef = useRef<boolean>(false);
  const sendChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    audioHandleRef.current?.stop();
    audioHandleRef.current = null;
    setIsPlayingOtherSong(false);
    return () => {
      audioHandleRef.current?.stop();
      audioHandleRef.current = null;
    };
  }, [conversationId, otherUser.noteSongPreviewUrl]);

  const toggleOtherSong = () => {
    const url = otherUser.noteSongPreviewUrl;
    if (!url) return;
    if (isPlayingOtherSong && audioHandleRef.current) {
      audioHandleRef.current.stop();
      audioHandleRef.current = null;
      setIsPlayingOtherSong(false);
      return;
    }
    audioHandleRef.current?.stop();
    audioHandleRef.current = null;
    setIsPlayingOtherSong(true);

    void startNoteAudioPlayback(otherUser, {
      onEnded: () => {
        audioHandleRef.current = null;
        setIsPlayingOtherSong(false);
      },
    }).then((handle) => {
      if (handle) {
        audioHandleRef.current = handle;
      } else {
        setIsPlayingOtherSong(false);
      }
    });
  };

  // Reset thread-scoped UI state cleanly when switching conversations
  useEffect(() => {
    setMessages([]);
    setPendingMessages([]);
    setReplyTarget(null);
    setSendError(null);
    setStreamError(null);
    setSelectedAiMode(null);
    setShowAiPlusMenu(false);
    setIsAiThinking(false);
    setShowHeaderMenu(false);
    setLinkPreviewsByMsgId({});
    setLoadingPreviewMsgId(null);
    setPreviewErrorByMsgId({});
    setHasInitialBatchLoaded(false);
    setShowScrollBottom(false);
    hasInitialScrolledRef.current = false;

    if (window.innerWidth >= 768) {
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [conversationId]);

  // Subscribe to messages in real time once conversation document is ready
  useEffect(() => {
    if (isPreparing) {
      return;
    }

    const unsubMessages = subscribeMessages(
      conversationId,
      (items) => {
        setStreamError(null);
        setMessages(items);
      },
      (err) => {
        setStreamError(parseFriendlyError(err, 'Unable to load messages right now.'));
      },
    );

    const unsubMembers = subscribeConversationMembers(
      conversationId,
      (memberMap) => {
        setMembers(memberMap);
      },
      () => {
        // Non-fatal presence listener error
      },
    );

    void markConversationRead(conversationId, currentUser.uid);

    // Watch corresponding Stream channel for real-time presence, typing & read receipts
    void ensureAndWatchStreamChannel(currentUser, otherUser).then((ch) => {
      if (ch) {
        void markStreamChannelRead(conversationId);
      }
    });

    return () => {
      unsubMessages();
      unsubMembers();
    };
  }, [conversationId, currentUser, otherUser, isPreparing, retryTick]);

  const visibleMessages = useMemo(() => {
    if (!clearedAtMs) return messages;
    return messages.filter((m) => !m.createdAt || m.createdAt.toMillis() > clearedAtMs);
  }, [messages, clearedAtMs]);

  const displayMessages = useMemo(() => {
    if (pendingMessages.length === 0) return visibleMessages;
    const confirmedIds = new Set(messages.map((m) => m.id));
    const remainingPending = pendingMessages.filter((p) => !confirmedIds.has(p.id));
    if (remainingPending.length === 0) return visibleMessages;
    return [...visibleMessages, ...remainingPending];
  }, [visibleMessages, messages, pendingMessages]);

  // Mark read whenever new messages arrive from the other user
  useEffect(() => {
    if (messages.length === 0) return;
    const latest = messages[messages.length - 1];
    if (latest.senderId !== currentUser.uid) {
      void markConversationRead(conversationId, currentUser.uid);
      void markStreamChannelRead(conversationId);
    }
  }, [messages, conversationId, currentUser.uid]);

  // Snap to bottom on first load, smooth-scroll on subsequent messages or AI thinking
  useEffect(() => {
    if (displayMessages.length === 0 && !isAiThinking) return;
    if (!hasInitialScrolledRef.current) {
      hasInitialScrolledRef.current = true;
      endRef.current?.scrollIntoView({ behavior: 'auto' });
      const raf = window.requestAnimationFrame(() => {
        setHasInitialBatchLoaded(true);
      });
      return () => window.cancelAnimationFrame(raf);
    }
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [displayMessages.length, isAiThinking]);

  const handleMessageListScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nextShow = distanceFromBottom > 240;
    setShowScrollBottom((prev) => (prev === nextShow ? prev : nextShow));
  };

  const scrollToBottom = () => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Escape cancels reply or AI mode cleanly
  useEffect(() => {
    if (!replyTarget && !selectedAiMode && !showAiPlusMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setReplyTarget(null);
        setSelectedAiMode(null);
        setShowAiPlusMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [replyTarget, selectedAiMode, showAiPlusMenu]);

  // Close + AI menu on outside click
  useEffect(() => {
    if (!showAiPlusMenu) return;
    const handleOutside = () => setShowAiPlusMenu(false);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [showAiPlusMenu]);

  // Tick every 2s to expire typing indicator cleanly
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 2000);
    return () => window.clearInterval(interval);
  }, []);

  const otherMember = members[otherUser.uid];
  const isOtherTyping = Boolean(
    (streamTyping && streamTyping.uid === otherUser.uid && nowMs - streamTyping.startedAtMs < 7500) ||
      isMemberTyping(otherMember, nowMs),
  );
  const isOtherOnline = isUserOnlineOrActive(otherUser.lastActiveAt, otherPresence);
  const presenceLabel = formatPresenceStatus(otherUser.lastActiveAt, otherPresence);

  // Close header menu on outside click or Escape
  useEffect(() => {
    if (!showHeaderMenu) return;
    const handleOutside = () => setShowHeaderMenu(false);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowHeaderMenu(false);
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [showHeaderMenu]);

  const lastOwnMessageId = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      if (
        visibleMessages[i].senderId === currentUser.uid &&
        visibleMessages[i].type !== 'ai' &&
        !visibleMessages[i].isDeleted
      ) {
        return visibleMessages[i].id;
      }
    }
    return null;
  }, [visibleMessages, currentUser.uid]);

  const isLastOwnSeen = useMemo(() => {
    if (!lastOwnMessageId) return false;
    const msg = messages.find((m) => m.id === lastOwnMessageId);
    if (!msg?.createdAt) return false;
    const firestoreReadMs = otherMember?.lastReadAt?.toMillis() ?? 0;
    const latestReadMs = Math.max(firestoreReadMs, streamOtherLastReadMs ?? 0);
    return latestReadMs >= msg.createdAt.toMillis();
  }, [lastOwnMessageId, otherMember?.lastReadAt, streamOtherLastReadMs, messages]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!val.trim()) {
      void sendStreamTypingStop(conversationId);
      return;
    }
    const now = Date.now();
    if (now - lastTypingPingRef.current > 1800 && !isPreparing) {
      lastTypingPingRef.current = now;
      void sendStreamTypingStart(conversationId);
      void updateTypingStatus(conversationId, currentUser.uid);
    }
  };

  const enqueueSend = (payload: {
    text: string;
    type: MessageType;
    replyToId?: string;
    replyToPreview?: string;
  }): string | null => {
    const cleanText = payload.text.trim().slice(0, MAX_MESSAGE_TEXT);
    if (!cleanText) return null;

    const msgId = createMessageId(conversationId);
    const optimistic: Message = {
      id: msgId,
      conversationId,
      senderId: currentUser.uid,
      text: cleanText,
      type: payload.type,
      replyToId: (payload.replyToId || '').slice(0, 128),
      replyToPreview: (payload.replyToPreview || '').slice(0, MAX_REPLY_PREVIEW),
      likedBy: [],
      isDeleted: false,
      createdAt: null,
      updatedAt: null,
    };

    setPendingMessages((prev) => [...prev, optimistic]);
    setSendError(null);
    void sendStreamTypingStop(conversationId);

    sendChainRef.current = sendChainRef.current.then(async () => {
      try {
        if (waitForPreparation) {
          await waitForPreparation();
        }
        await sendMessage(conversationId, currentUser.uid, otherUser.uid, {
          id: msgId,
          text: cleanText,
          type: payload.type,
          replyToId: optimistic.replyToId,
          replyToPreview: optimistic.replyToPreview,
        });
        setPendingMessages((prev) => prev.filter((m) => m.id !== msgId));
        void mirrorStreamMessage(conversationId, cleanText);
      } catch (err) {
        setPendingMessages((prev) => prev.filter((m) => m.id !== msgId));
        if (payload.type === 'text') {
          setDraft((curr) => curr || cleanText);
        }
        setSendError(parseFriendlyError(err, 'Failed to send message. Please try again.'));
      }
    });

    return msgId;
  };

  const isMentioningAi = /^(@ai|\/ai|@sang\s*rahiyo)(\s|$)/i.test(draft.trimStart());
  const activeAiMode: ChatAiMode | null = selectedAiMode || (isMentioningAi ? 'ai' : null);
  const isAiComposerActive = activeAiMode !== null;

  const handleSendText = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;

    const currentReply = replyTarget;

    if (activeAiMode) {
      if (isAiThinking) return;
      const aiPrompt = trimmed.replace(/^(@ai|\/ai|@sang\s*rahiyo)[:,\s]*/i, '').trim();
      if (!aiPrompt) {
        setSendError('Write a question or topic after selecting an option.');
        inputRef.current?.focus();
        return;
      }

      const modeToSend = activeAiMode;
      const prefixTag =
        modeToSend === 'web_research'
          ? '@Web Research'
          : modeToSend === 'online_research'
            ? '@Online Research'
            : '@Sang Rahiyo';
      const displayPrompt = `${prefixTag} ${aiPrompt}`;
      setDraft('');
      setReplyTarget(null);
      setSelectedAiMode(null);
      setShowAiPlusMenu(false);
      setSendError(null);

      const promptMsgId = enqueueSend({
        text: displayPrompt,
        type: 'text',
        replyToId: currentReply?.id || '',
        replyToPreview: currentReply ? truncateText(currentReply.text, MAX_REPLY_PREVIEW) : '',
      });

      const recentHistory = visibleMessages
        .filter((m) => !m.isDeleted)
        .slice(-8)
        .map((m) => ({
          senderName:
            m.type === 'ai'
              ? 'Sang Rahiyo'
              : m.senderId === currentUser.uid
                ? currentUser.displayName
                : otherUser.displayName,
          text: m.text,
          isAi: m.type === 'ai',
        }));

      const targetConvId = conversationId;
      setIsAiThinking(true);
      void askChatAi({
        prompt: aiPrompt,
        currentUserName: currentUser.displayName,
        otherUserName: otherUser.displayName,
        history: recentHistory,
        mode: modeToSend,
      })
        .then(({ reply }) => {
          if (targetConvId !== conversationId) return;
          enqueueSend({
            text: reply,
            type: 'ai',
            replyToId: promptMsgId || '',
            replyToPreview: truncateText(displayPrompt, MAX_REPLY_PREVIEW),
          });
        })
        .catch((err) => {
          if (targetConvId !== conversationId) return;
          setSendError(parseFriendlyError(err, 'Sang Rahiyo could not respond right now.'));
        })
        .finally(() => {
          if (targetConvId === conversationId) {
            setIsAiThinking(false);
          }
        });

      inputRef.current?.focus();
      return;
    }

    setDraft('');
    setReplyTarget(null);

    enqueueSend({
      text: trimmed,
      type: 'text',
      replyToId: currentReply?.id || '',
      replyToPreview: currentReply ? truncateText(currentReply.text, MAX_REPLY_PREVIEW) : '',
    });

    inputRef.current?.focus();
  };

  const handleSendHeart = () => {
    enqueueSend({
      text: '❤️',
      type: 'heart',
    });
  };

  const handleSummarizeLink = async (msgId: string, url: string) => {
    setLoadingPreviewMsgId(msgId);
    setPreviewErrorByMsgId((prev) => {
      const next = { ...prev };
      delete next[msgId];
      return next;
    });
    try {
      const result = await summarizeChatLink(url);
      setLinkPreviewsByMsgId((prev) => ({ ...prev, [msgId]: result }));
    } catch (err) {
      setPreviewErrorByMsgId((prev) => ({
        ...prev,
        [msgId]: parseFriendlyError(err, 'Could not summarize this link.'),
      }));
    } finally {
      setLoadingPreviewMsgId((curr) => (curr === msgId ? null : curr));
    }
  };

  return (
    <section className="flex flex-col h-full flex-1 bg-white dark:bg-[#120D10] min-w-0">
      {/* Chat Header */}
      <header className="px-4 sm:px-6 py-3.5 border-b border-sky-100 dark:border-stone-800/90 flex items-center justify-between gap-4 shrink-0 bg-white/95 dark:bg-[#120D10]/90 backdrop-blur-md">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back to inbox"
            className="md:hidden min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#1E161B]"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => onInspectOtherUser(otherUser, visibleMessages)}
            className="flex items-center gap-3 min-w-0 text-left group"
          >
            <Avatar
              src={otherUser.avatarUrl}
              name={otherUser.displayName}
              size="sm"
              hasRing={Boolean(otherUser.note || otherUser.noteSongTitle)}
              isActive={isOtherOnline}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-stone-50 truncate group-hover:text-pink-600 dark:group-hover:text-rose-400 transition-colors">
                  {otherUser.displayName}
                </h2>
                {isPinned && (
                  <Pin className="h-3.5 w-3.5 text-pink-500 dark:text-rose-400 shrink-0" aria-label="Pinned chat" />
                )}
                {hasLock && (
                  <Lock className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" aria-label="Password locked" />
                )}
              </div>
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-stone-400 truncate">
                <span>@{otherUser.username}</span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    isOtherTyping
                      ? 'text-pink-600 dark:text-rose-400 font-medium'
                      : isOtherOnline
                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                        : ''
                  }
                >
                  {isOtherTyping ? 'Typing…' : presenceLabel}
                </span>
              </div>
            </div>
          </button>
        </div>

        <div className="relative flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onInspectOtherUser(otherUser, visibleMessages)}
            aria-label="View profile details"
            title="View profile"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-rose-950/40 hover:text-pink-600 dark:hover:text-rose-400 transition-colors shrink-0"
          >
            <Info className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowHeaderMenu((prev) => !prev);
            }}
            aria-label="Chat options"
            aria-expanded={showHeaderMenu}
            title="Chat options"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-rose-950/40 hover:text-pink-600 dark:hover:text-rose-400 transition-colors shrink-0"
          >
            <MoreVertical className="h-5 w-5" />
          </button>

          <AnimatePresence>
            {showHeaderMenu && (
              <motion.div
                key="header-options-menu"
                variants={popoverDownVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                onClick={(e) => e.stopPropagation()}
                role="menu"
                className="absolute right-0 top-12 z-30 w-52 origin-top-right rounded-xl bg-white dark:bg-[#1B1418] border border-sky-100 dark:border-stone-800 shadow-lg py-1.5 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowHeaderMenu(false);
                    onInspectOtherUser(otherUser, visibleMessages);
                  }}
                  className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors"
                >
                  <UserIcon className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                  <span>View profile</span>
                </button>

                {onTogglePin && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onTogglePin();
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors"
                  >
                    {isPinned ? (
                      <PinOff className="h-3.5 w-3.5 text-pink-600" />
                    ) : (
                      <Pin className="h-3.5 w-3.5 text-sky-600" />
                    )}
                    <span>{isPinned ? 'Unpin chat' : 'Pin chat'}</span>
                  </button>
                )}

                {onOpenChatLock && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onOpenChatLock();
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    <span>{hasLock ? 'Manage chat password' : 'Set chat password'}</span>
                  </button>
                )}

                {hasLock && onLockNow && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onLockNow();
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-slate-700 dark:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors"
                  >
                    <Lock className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Lock chat now</span>
                  </button>
                )}

                {onRequestDeleteChat && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onRequestDeleteChat();
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center gap-2.5 text-pink-600 dark:text-rose-400 hover:bg-pink-50 dark:hover:bg-rose-950/40 border-t border-sky-100/80 dark:border-stone-800/80 mt-1 pt-2.5 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete chat</span>
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      {/* Message Stream */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={scrollContainerRef}
          onScroll={handleMessageListScroll}
          className="flex-1 overflow-y-auto smooth-scroll px-4 sm:px-6 py-5 space-y-2 bg-gradient-to-br from-white via-sky-50/45 to-pink-50/45 dark:bg-none dark:bg-[#120D10]"
        >
        {/* Conversation Intro Banner */}
        <div className="py-6 flex flex-col items-center text-center space-y-2.5 border-b border-sky-100/80 dark:border-stone-800/70 mb-4">
          <Avatar
            src={otherUser.avatarUrl}
            name={otherUser.displayName}
            size="xl"
            hasRing={Boolean(otherUser.note || otherUser.noteSongTitle)}
          />
          <div>
            <p className="text-base font-semibold text-slate-900 dark:text-stone-50">
              {otherUser.displayName}
            </p>
            <p className="text-xs text-slate-500 dark:text-stone-400">
              @{otherUser.username}
              {otherUser.bio ? ` · ${otherUser.bio}` : ''}
            </p>
          </div>
          {(otherUser.note || otherUser.noteSongTitle) && (
            <div className="max-w-xs w-full rounded-xl bg-white/90 dark:bg-[#1B1418] border border-pink-100 dark:border-stone-800 px-3 py-2 flex items-center gap-2.5 text-left">
              {otherUser.noteSongArtworkUrl ? (
                <img
                  src={otherUser.noteSongArtworkUrl}
                  alt={otherUser.noteSongTitle || 'Song cover'}
                  referrerPolicy="no-referrer"
                  className="h-8 w-8 rounded-lg object-cover shrink-0"
                />
              ) : (
                <div className="h-8 w-8 rounded-lg bg-pink-50 dark:bg-rose-950/50 flex items-center justify-center text-pink-600 dark:text-rose-400 shrink-0">
                  <Music className="h-4 w-4" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                {otherUser.noteSongTitle && (
                  <p className="text-xs font-semibold text-slate-900 dark:text-stone-100 truncate">
                    {otherUser.noteSongTitle}
                    {otherUser.noteSongArtist ? ` · ${otherUser.noteSongArtist}` : ''}
                  </p>
                )}
                {otherUser.note && (
                  <p className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                    “{otherUser.note}”
                  </p>
                )}
              </div>
              {otherUser.noteSongPreviewUrl && (
                <button
                  type="button"
                  onClick={toggleOtherSong}
                  aria-label={isPlayingOtherSong ? 'Pause song note' : 'Play song note'}
                  className="h-7 w-7 rounded-full bg-pink-600 hover:bg-pink-700 text-white flex items-center justify-center shrink-0 transition-colors"
                >
                  {isPlayingOtherSong ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
                </button>
              )}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onInspectOtherUser(otherUser, visibleMessages)}
              className="rounded-xl bg-gradient-to-r from-sky-100 to-pink-100 dark:bg-none dark:bg-rose-950/50 hover:from-sky-200/70 hover:to-pink-200/70 dark:hover:bg-rose-950/80 px-4 py-1.5 text-xs font-semibold text-slate-800 dark:text-rose-300 transition-colors"
            >
              View profile
            </button>
            {onOpenNoteModal && (
              <button
                type="button"
                onClick={onOpenNoteModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-pink-200 dark:border-rose-900/60 bg-white/80 dark:bg-[#1B1418] hover:bg-pink-50 dark:hover:bg-rose-950/40 px-3.5 py-1.5 text-xs font-semibold text-pink-700 dark:text-rose-300 transition-colors whitespace-nowrap"
              >
                <Music className="h-3.5 w-3.5" />
                <span>Your song note</span>
              </button>
            )}
          </div>
        </div>

        {streamError && (
          <div
            role="alert"
            className="rounded-xl border border-pink-200 dark:border-rose-900 bg-pink-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-pink-800 dark:text-rose-300 flex items-center justify-between gap-3"
          >
            <span>{streamError}</span>
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="font-semibold underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {displayMessages.map((msg) => {
          const isMine = msg.senderId === currentUser.uid;
          const isAiMessage = msg.type === 'ai' && !msg.isDeleted;
          const alignRight = isMine && !isAiMessage;
          const isPending = !msg.createdAt;
          const likedByMe = msg.likedBy.includes(currentUser.uid);
          const hasLikes = msg.likedBy.length > 0;
          const isBigHeart = msg.type === 'heart' && msg.text === '❤️' && !msg.isDeleted;
          const askedByLabel = isMine ? 'you' : `@${otherUser.username}`;
          const firstUrl = !msg.isDeleted && !isBigHeart ? extractFirstPublicUrl(msg.text) : null;
          const linkPreview = linkPreviewsByMsgId[msg.id];
          const linkPreviewError = previewErrorByMsgId[msg.id];
          const isSummarizingLink = loadingPreviewMsgId === msg.id;

          return (
            <motion.div
              key={msg.id}
              initial={hasInitialBatchLoaded ? { opacity: 0, y: 10, scale: 0.985 } : false}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              className={`group flex flex-col ${alignRight ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`flex items-end gap-2 max-w-[85%] sm:max-w-[70%] ${
                  alignRight ? 'flex-row-reverse' : 'flex-row'
                }`}
              >
                {isAiMessage ? (
                  <div
                    aria-hidden="true"
                    className="h-7 w-7 rounded-full bg-gradient-to-br from-sky-500 to-pink-500 text-white flex items-center justify-center shrink-0 mb-1 shadow-xs"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                  </div>
                ) : (
                  !isMine && (
                    <Avatar
                      src={otherUser.avatarUrl}
                      name={otherUser.displayName}
                      size="xs"
                      className="mb-1"
                    />
                  )
                )}

                <div className="relative">
                  {msg.isDeleted ? (
                    <div className="rounded-2xl border border-sky-200/80 dark:border-stone-800 bg-white/80 dark:bg-transparent px-3.5 py-2 text-xs text-slate-400 dark:text-stone-500">
                      Message unsent
                    </div>
                  ) : isBigHeart ? (
                    <button
                      type="button"
                      onDoubleClick={() => {
                        if (!isPending) void toggleMessageLike(conversationId, msg, currentUser.uid);
                      }}
                      title={formatMessageClock(msg.createdAt)}
                      className="text-4xl leading-none py-1 select-none hover:scale-105 transition-transform"
                    >
                      ❤️
                    </button>
                  ) : isAiMessage ? (
                    <div
                      onDoubleClick={() => {
                        if (!isPending) void toggleMessageLike(conversationId, msg, currentUser.uid);
                      }}
                      title={formatMessageClock(msg.createdAt)}
                      className={`rounded-2xl rounded-bl-sm px-4 py-2.5 text-sm leading-relaxed break-words select-text transition-opacity duration-150 bg-white border border-sky-200/90 text-slate-900 shadow-xs dark:bg-[#191520] dark:border-sky-800/50 dark:text-stone-50 ${
                        isPending ? 'opacity-85' : 'opacity-100'
                      }`}
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                        <Sparkles className="h-3 w-3 text-pink-500 dark:text-rose-400 shrink-0" />
                        <span>Sang Rahiyo</span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-stone-600">·</span>
                        <span className="font-normal text-slate-500 dark:text-stone-400">
                          Asked by {askedByLabel}
                        </span>
                      </div>
                      {msg.replyToPreview && (
                        <div className="mb-1.5 rounded-lg px-2.5 py-1.5 text-xs truncate bg-sky-50/80 text-slate-600 dark:bg-stone-800/80 dark:text-stone-300">
                          {msg.replyToPreview}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                    </div>
                  ) : (
                    <div
                      onDoubleClick={() => {
                        if (!isPending) void toggleMessageLike(conversationId, msg, currentUser.uid);
                      }}
                      title={formatMessageClock(msg.createdAt)}
                      className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed break-words select-text transition-opacity duration-150 ${
                        isPending ? 'opacity-85' : 'opacity-100'
                      } ${
                        isMine
                          ? 'bg-pink-100/90 border border-pink-200/80 text-slate-900 dark:border-transparent dark:bg-rose-600 dark:text-white rounded-br-sm'
                          : 'bg-sky-100/80 border border-sky-200/70 text-slate-900 dark:border-transparent dark:bg-[#1E161B] dark:text-stone-50 rounded-bl-sm'
                      }`}
                    >
                      {msg.replyToPreview && (
                        <div
                          className={`mb-1.5 rounded-lg px-2.5 py-1.5 text-xs truncate ${
                            isMine
                              ? 'bg-white/75 text-slate-700 dark:bg-rose-700/70 dark:text-white/95'
                              : 'bg-white/80 text-slate-700 dark:bg-stone-800 dark:text-stone-300'
                          }`}
                        >
                          {msg.replyToPreview}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                    </div>
                  )}

                  <AnimatePresence>
                    {hasLikes && !msg.isDeleted && (
                      <motion.button
                        key={`likes-${msg.id}`}
                        type="button"
                        initial={{ opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.65 }}
                        whileTap={{ scale: 0.85 }}
                        transition={{ duration: 0.18, ease: EASE_OUT_EXPO }}
                        onClick={() => void toggleMessageLike(conversationId, msg, currentUser.uid)}
                        aria-label="Toggle heart reaction"
                        className={`absolute -bottom-2.5 ${
                          alignRight ? 'left-2' : 'right-2'
                        } inline-flex items-center gap-0.5 rounded-full bg-white dark:bg-[#23191E] border border-pink-200 dark:border-rose-900/60 px-1.5 py-0.5 text-[11px] shadow-xs`}
                      >
                        <Heart className="h-3 w-3 fill-pink-500 text-pink-500" />
                        {msg.likedBy.length > 1 && (
                          <span className="font-mono-tabular text-[10px] text-slate-600 dark:text-stone-300">
                            {msg.likedBy.length}
                          </span>
                        )}
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>

                {/* Message Actions (always gently reachable on mobile, hover on desktop) */}
                {!msg.isDeleted && !isPending && (
                  <div className="opacity-70 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 pb-1">
                    <button
                      type="button"
                      onClick={() => void toggleMessageLike(conversationId, msg, currentUser.uid)}
                      aria-label={likedByMe ? 'Remove heart' : 'Heart message'}
                      className="p-1.5 rounded-full text-slate-400 hover:text-pink-500 hover:bg-pink-50 dark:hover:bg-rose-950/50"
                    >
                      <Heart className={`h-3.5 w-3.5 ${likedByMe ? 'fill-pink-500 text-pink-500' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTarget(msg);
                        inputRef.current?.focus();
                      }}
                      aria-label="Reply to message"
                      className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-stone-200 hover:bg-sky-50 dark:hover:bg-[#1E161B]"
                    >
                      <Reply className="h-3.5 w-3.5" />
                    </button>
                    {isMine && (
                      <button
                        type="button"
                        onClick={() => void unsendMessage(conversationId, msg.id)}
                        aria-label="Unsend message"
                        className="p-1.5 rounded-full text-slate-400 hover:text-pink-600 hover:bg-pink-50 dark:hover:bg-rose-950/50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {firstUrl && !isPending && (
                <div className="mt-1.5 max-w-[85%] sm:max-w-[70%]">
                  {linkPreview ? (
                    <div className="rounded-xl border border-sky-200/80 dark:border-stone-800 bg-white dark:bg-[#1B1418] p-3 text-left space-y-1.5 shadow-xs">
                      <div className="flex items-start justify-between gap-2">
                        <a
                          href={linkPreview.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-semibold text-sky-700 dark:text-sky-300 hover:underline inline-flex items-center gap-1 min-w-0"
                        >
                          <span className="truncate">{linkPreview.title}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            setLinkPreviewsByMsgId((prev) => {
                              const next = { ...prev };
                              delete next[msg.id];
                              return next;
                            })
                          }
                          aria-label="Close link summary"
                          className="p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-stone-200 shrink-0"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {linkPreview.summary && (
                        <p className="text-xs text-slate-600 dark:text-stone-300 leading-relaxed">
                          {linkPreview.summary}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className={`flex items-center gap-2 ${alignRight ? 'justify-end' : 'justify-start'}`}>
                      <button
                        type="button"
                        disabled={isSummarizingLink}
                        onClick={() => void handleSummarizeLink(msg.id, firstUrl)}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-200/80 dark:border-stone-800 bg-white/85 dark:bg-[#1B1418] hover:bg-sky-50 dark:hover:bg-[#23191E] disabled:opacity-60 px-2.5 py-1 text-[11px] font-medium text-sky-700 dark:text-sky-300 transition-colors"
                      >
                        <Globe className={`h-3 w-3 ${isSummarizingLink ? 'animate-spin' : ''}`} />
                        <span>{isSummarizingLink ? 'Reading link…' : 'Summarize link'}</span>
                      </button>
                      {linkPreviewError && (
                        <span className="text-[11px] text-pink-600 dark:text-rose-400">
                          {linkPreviewError}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className={`mt-1 flex items-center gap-2 text-[10px] text-slate-400 ${hasLikes ? 'pt-1.5' : ''}`}>
                <span className="font-mono-tabular">{formatMessageClock(msg.createdAt)}</span>
                {alignRight && msg.id === lastOwnMessageId && isLastOwnSeen && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-pink-600 dark:text-rose-400">Seen</span>
                  </>
                )}
              </div>
            </motion.div>
          );
        })}

        <AnimatePresence>
          {isAiThinking && (
            <motion.div
              key="ai-thinking-bubble"
              variants={bannerSlideVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="flex items-end gap-2 pt-1"
            >
              <div className="h-7 w-7 rounded-full bg-gradient-to-br from-sky-500 to-pink-500 text-white flex items-center justify-center shrink-0">
                <Sparkles className="h-3.5 w-3.5 animate-pulse" />
              </div>
              <div className="rounded-2xl rounded-bl-sm bg-white border border-sky-200/90 dark:border-sky-800/50 dark:bg-[#191520] px-3.5 py-2 text-xs text-slate-700 dark:text-sky-200 inline-flex items-center gap-2">
                <span>Sang Rahiyo is thinking</span>
                <span className="inline-flex items-center gap-1" aria-hidden="true">
                  {[0, 0.14, 0.28].map((delay) => (
                    <motion.span
                      key={delay}
                      animate={{ y: [0, -3, 0], opacity: [0.45, 1, 0.45] }}
                      transition={{ duration: 0.9, repeat: Infinity, delay, ease: 'easeInOut' }}
                      className="h-1.5 w-1.5 rounded-full bg-sky-500 dark:bg-sky-300"
                    />
                  ))}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {isOtherTyping && (
            <motion.div
              key="other-typing-bubble"
              variants={bannerSlideVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="flex items-end gap-2 pt-1"
            >
              <Avatar src={otherUser.avatarUrl} name={otherUser.displayName} size="xs" />
              <div className="rounded-2xl rounded-bl-sm bg-sky-50 border border-sky-200/70 dark:border-transparent dark:bg-rose-950/40 px-3.5 py-2 text-xs text-slate-700 dark:text-rose-300 inline-flex items-center gap-2">
                <span>{otherUser.displayName.split(' ')[0]} is typing</span>
                <span className="inline-flex items-center gap-1" aria-hidden="true">
                  {[0, 0.14, 0.28].map((delay) => (
                    <motion.span
                      key={delay}
                      animate={{ y: [0, -3, 0], opacity: [0.45, 1, 0.45] }}
                      transition={{ duration: 0.9, repeat: Infinity, delay, ease: 'easeInOut' }}
                      className="h-1.5 w-1.5 rounded-full bg-pink-500 dark:bg-rose-400"
                    />
                  ))}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div ref={endRef} />
        </div>

        {/* Scroll-to-latest Floating Button */}
        <AnimatePresence>
          {showScrollBottom && (
            <motion.button
              key="scroll-to-bottom"
              type="button"
              variants={popoverUpVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.92 }}
              onClick={scrollToBottom}
              aria-label="Scroll to latest messages"
              className="absolute bottom-4 right-5 z-20 h-10 w-10 rounded-full bg-white/95 dark:bg-[#1B1418]/95 border border-sky-200 dark:border-stone-700 shadow-md flex items-center justify-center text-pink-600 dark:text-rose-400 hover:bg-sky-50 dark:hover:bg-[#23191E] backdrop-blur-sm transition-colors"
            >
              <ChevronDown className="h-5 w-5" />
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Composer */}
      <div className="relative border-t border-sky-100 dark:border-stone-800/90 p-3 sm:p-4 bg-white/95 dark:bg-[#120D10] shrink-0">
        <AnimatePresence>
          {isAiComposerActive && (
            <motion.div
              key="ai-composer-banner"
              variants={bannerSlideVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="mb-2.5 flex items-center justify-between gap-2 rounded-xl bg-gradient-to-r from-sky-50 to-pink-50 border border-sky-200/80 dark:border-sky-900/50 dark:bg-none dark:bg-[#191520] px-3.5 py-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                {activeAiMode === 'web_research' ? (
                  <Globe className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                ) : activeAiMode === 'online_research' ? (
                  <Compass className="h-3.5 w-3.5 text-pink-600 dark:text-rose-400 shrink-0" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                )}
                <span className="font-medium text-slate-800 dark:text-stone-100 truncate">
                  {activeAiMode === 'web_research'
                    ? 'Web research (Firecrawl) · Results shared in chat'
                    : activeAiMode === 'online_research'
                      ? 'Online research (Tavily) · Results shared in chat'
                      : 'Sang Rahiyo · Reply will appear in this chat'}
                </span>
              </div>
              {selectedAiMode && (
                <button
                  type="button"
                  onClick={() => setSelectedAiMode(null)}
                  aria-label="Exit AI mode"
                  className="p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-stone-200 shrink-0"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {replyTarget && (
            <motion.div
              key="reply-composer-banner"
              variants={bannerSlideVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              className="mb-2.5 flex items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-sky-50 to-pink-50 border border-pink-100 dark:border-transparent dark:bg-none dark:bg-[#1E161B] px-3.5 py-2 text-xs"
            >
              <div className="min-w-0">
                <span className="font-medium text-slate-900 dark:text-stone-100 block">
                  Replying to {replyTarget.senderId === currentUser.uid ? 'yourself' : otherUser.displayName}
                </span>
                <span className="text-slate-500 dark:text-stone-400 truncate block">
                  {replyTarget.text}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                aria-label="Cancel reply"
                className="p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-stone-200 shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {sendError && (
            <motion.p
              key="send-error-banner"
              variants={bannerSlideVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              role="alert"
              className="mb-2 text-xs text-pink-700 dark:text-rose-400 px-1"
            >
              {sendError}
            </motion.p>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showAiPlusMenu && (
            <motion.div
              key="ai-plus-popover"
              variants={popoverUpVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
              role="menu"
              aria-label="AI and research options"
              className="absolute bottom-[74px] left-3 sm:left-4 z-30 w-64 origin-bottom-left rounded-2xl bg-white dark:bg-[#1B1418] border border-sky-200/80 dark:border-stone-800 shadow-xl py-1.5 text-xs"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSelectedAiMode('ai');
                  setShowAiPlusMenu(false);
                  inputRef.current?.focus();
                }}
                className={`w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors ${
                  selectedAiMode === 'ai' ? 'bg-sky-50/80 dark:bg-[#23191E]' : ''
                }`}
              >
                <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-sky-100 to-pink-100 dark:from-sky-950/60 dark:to-rose-950/60 flex items-center justify-center text-sky-600 dark:text-sky-300 shrink-0">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-stone-50">Sang Rahiyo</div>
                  <div className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                    In-chat assistant
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSelectedAiMode('web_research');
                  setShowAiPlusMenu(false);
                  inputRef.current?.focus();
                }}
                className={`w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors ${
                  selectedAiMode === 'web_research' ? 'bg-sky-50/80 dark:bg-[#23191E]' : ''
                }`}
              >
                <div className="h-8 w-8 rounded-xl bg-sky-100/80 dark:bg-sky-950/50 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                  <Globe className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-stone-50">Web research</div>
                  <div className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                    Powered by Firecrawl
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSelectedAiMode('online_research');
                  setShowAiPlusMenu(false);
                  inputRef.current?.focus();
                }}
                className={`w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-sky-50 dark:hover:bg-[#23191E] transition-colors ${
                  selectedAiMode === 'online_research' ? 'bg-sky-50/80 dark:bg-[#23191E]' : ''
                }`}
              >
                <div className="h-8 w-8 rounded-xl bg-pink-100/80 dark:bg-rose-950/50 flex items-center justify-center text-pink-600 dark:text-rose-400 shrink-0">
                  <Compass className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-stone-50">Online research</div>
                  <div className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                    Powered by Tavily
                  </div>
                </div>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <form onSubmit={handleSendText} className="flex items-center gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={(e) => {
              e.stopPropagation();
              setShowAiPlusMenu((prev) => !prev);
            }}
            aria-expanded={showAiPlusMenu}
            aria-haspopup="menu"
            aria-label="AI and research options"
            title="AI, Web research (Firecrawl), Online research (Tavily)"
            className={`min-h-[44px] px-3 rounded-full inline-flex items-center gap-1.5 text-xs font-semibold transition-colors shrink-0 border ${
              isAiComposerActive || showAiPlusMenu
                ? 'bg-gradient-to-r from-sky-500 to-pink-500 text-white border-transparent shadow-xs'
                : 'bg-sky-50/80 dark:bg-[#1E161B] text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-stone-800 hover:border-pink-300 hover:text-pink-600 dark:hover:text-rose-300'
            }`}
          >
            <Plus className={`h-4 w-4 transition-transform duration-200 ${showAiPlusMenu ? 'rotate-45' : ''}`} />
            <span>
              {activeAiMode === 'web_research'
                ? 'Web'
                : activeAiMode === 'online_research'
                  ? 'Online'
                  : 'AI'}
            </span>
          </motion.button>

          <input
            ref={inputRef}
            type="text"
            enterKeyHint="send"
            maxLength={MAX_MESSAGE_TEXT}
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            placeholder={
              activeAiMode === 'web_research'
                ? 'Topic or URL for Firecrawl web research…'
                : activeAiMode === 'online_research'
                  ? 'Question for Tavily online research…'
                  : activeAiMode === 'ai'
                    ? 'Ask Sang Rahiyo anything for this chat…'
                    : 'Write a message or tap + AI…'
            }
            className={`flex-1 min-h-[44px] rounded-full border bg-sky-50/55 dark:bg-[#1E161B] px-4 py-2 text-sm text-slate-900 dark:text-stone-50 placeholder:text-slate-400 transition-colors focus:outline-none focus:ring-2 ${
              isAiComposerActive
                ? 'border-sky-400 dark:border-sky-500 focus:ring-pink-400 dark:focus:ring-sky-400'
                : 'border-sky-200 dark:border-stone-800 focus:ring-sky-400 dark:focus:ring-rose-500'
            }`}
          />

          {draft.trim().length > 0 ? (
            <motion.button
              type="submit"
              whileTap={{ scale: 0.93 }}
              disabled={isAiComposerActive && isAiThinking}
              aria-label={isAiComposerActive ? 'Ask Sang Rahiyo' : 'Send message'}
              className={`min-h-[44px] px-4 rounded-full disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                isAiComposerActive
                  ? 'bg-gradient-to-r from-sky-600 to-pink-600 hover:from-sky-700 hover:to-pink-700'
                  : 'bg-pink-600 hover:bg-pink-700'
              }`}
            >
              {isAiComposerActive ? <Sparkles className="h-4 w-4" /> : <Send className="h-4 w-4" />}
              <span className="hidden sm:inline">{isAiComposerActive ? 'Ask' : 'Send'}</span>
            </motion.button>
          ) : (
            <motion.button
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.86 }}
              onClick={handleSendHeart}
              aria-label="Send heart"
              title="Send heart"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-pink-500 hover:bg-pink-50 dark:hover:bg-rose-950/40 transition-colors shrink-0"
            >
              <Heart className="h-5 w-5 fill-pink-500/15" />
            </motion.button>
          )}
        </form>
      </div>
    </section>
  );
}
