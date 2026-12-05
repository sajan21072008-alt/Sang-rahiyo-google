import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, MessageCircleHeart, Search, X } from 'lucide-react';
import { fullScreenSheetVariants } from '../lib/motion';
import { formatPresenceStatus, isUserOnlineOrActive } from '../lib/validation';
import { searchUsers } from '../services/chatService';
import { StreamPresenceState } from '../services/streamService';
import { UserPublicProfile } from '../types/chat';
import { Avatar } from './Avatar';

interface SearchPeopleModalProps {
  currentUid: string;
  initialUsers: UserPublicProfile[];
  presenceByUid?: Record<string, StreamPresenceState>;
  onClose: () => void;
  onSelectUser: (user: UserPublicProfile) => void;
}

export function SearchPeopleModal({
  currentUid,
  initialUsers,
  presenceByUid = {},
  onClose,
  onSelectUser,
}: SearchPeopleModalProps) {
  const [queryText, setQueryText] = useState('');
  const [results, setResults] = useState<UserPublicProfile[]>(() =>
    initialUsers.filter((u) => u.uid !== currentUid),
  );
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setIsSearching(true);
      void searchUsers(queryText, currentUid)
        .then((found) => {
          if (active) setResults(found);
        })
        .catch(() => {
          // Handled cleanly; keep current list
        })
        .finally(() => {
          if (active) setIsSearching(false);
        });
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [queryText, currentUid]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <motion.div
      variants={fullScreenSheetVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      className="fixed inset-0 z-50 w-full h-dvh flex flex-col bg-gradient-to-br from-white via-sky-50/40 to-pink-50/40 dark:bg-none dark:bg-[#120D10] text-slate-900 dark:text-stone-50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-message-title"
    >
      {/* Full-width Edge-to-Edge Header */}
      <header className="w-full px-4 sm:px-6 py-4 border-b border-sky-100 dark:border-stone-800 bg-white/95 dark:bg-[#120D10]/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back"
            className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 id="new-message-title" className="text-lg font-semibold text-slate-900 dark:text-stone-50 truncate">
            New message
          </h2>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close new message view"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-slate-500 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors shrink-0"
        >
          <X className="h-5 w-5" />
        </button>
      </header>

      {/* Edge-to-Edge Search Input Bar */}
      <div className="w-full px-4 sm:px-6 py-3 border-b border-sky-100 dark:border-stone-800 bg-white/80 dark:bg-[#161014] shrink-0">
        <div className="relative w-full">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-sky-600 dark:text-stone-400" />
          <input
            type="text"
            autoFocus
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search by @username or display name…"
            className="w-full rounded-xl bg-sky-50/85 border border-sky-200/70 dark:border-stone-800 dark:bg-[#1E161B] pl-10 pr-10 py-3 text-sm text-slate-900 dark:text-stone-50 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
          />
          {queryText && (
            <button
              type="button"
              onClick={() => setQueryText('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-stone-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Full-Height Edge-to-Edge Results */}
      <div className="flex-1 overflow-y-auto smooth-scroll divide-y divide-sky-100/70 dark:divide-stone-800/70 bg-white/60 dark:bg-[#120D10]">
        {isSearching && results.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500 dark:text-stone-400">
            Searching people…
          </div>
        ) : results.length === 0 ? (
          <div className="p-12 text-center space-y-1.5">
            <p className="text-base font-medium text-slate-900 dark:text-stone-100">
              No matching accounts
            </p>
            <p className="text-xs text-slate-500 dark:text-stone-400">
              Try searching an exact @username or check back once they join.
            </p>
          </div>
        ) : (
          results.map((person) => (
            <button
              key={person.uid}
              type="button"
              onClick={() => {
                onSelectUser(person);
                onClose();
              }}
              className="w-full flex items-center gap-3.5 px-4 sm:px-6 py-4 text-left hover:bg-gradient-to-r hover:from-sky-50 hover:to-pink-50 dark:hover:bg-none dark:hover:bg-[#1E161B] active:scale-[0.995] transition-[background-color,transform] duration-150"
            >
              <Avatar
                src={person.avatarUrl}
                name={person.displayName}
                size="md"
                hasRing={Boolean(person.note || person.noteSongTitle)}
                isActive={isUserOnlineOrActive(person.lastActiveAt, presenceByUid[person.uid])}
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-slate-900 dark:text-stone-50 truncate">
                  {person.displayName}
                </p>
                <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-stone-400 truncate">
                  <span>@{person.username}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      presenceByUid[person.uid]?.online
                        ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                        : ''
                    }
                  >
                    {formatPresenceStatus(person.lastActiveAt, presenceByUid[person.uid])}
                  </span>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-pink-50 dark:bg-rose-950/50 border border-pink-200/70 dark:border-rose-900/50 px-3 py-1.5 text-xs font-semibold text-pink-700 dark:text-rose-300 whitespace-nowrap shrink-0">
                <MessageCircleHeart className="h-3.5 w-3.5" />
                <span>Message</span>
              </span>
            </button>
          ))
        )}
      </div>
    </motion.div>
  );
}
