import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, Trash2, Unlock, X } from 'lucide-react';
import { hashChatPassword, verifyChatPassword } from '../lib/chatLock';
import { backdropVariants, modalSheetVariants } from '../lib/motion';
import { UserPublicProfile } from '../types/chat';
import { Avatar } from './Avatar';

interface ChatLockModalProps {
  mode: 'unlock' | 'set' | 'manage';
  otherUser: UserPublicProfile;
  existingHash: string;
  onClose: () => void;
  onUnlocked?: () => void;
  onSaveHash?: (nextHash: string) => Promise<void>;
}

export function ChatLockModal({
  mode,
  otherUser,
  existingHash,
  onClose,
  onUnlocked,
  onSaveHash,
}: ChatLockModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const primaryInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      primaryInputRef.current?.focus();
    }, 40);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isWorking) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, isWorking]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!currentPassword.trim()) {
      setErrorMsg('Enter your chat password.');
      return;
    }
    setIsWorking(true);
    try {
      const ok = await verifyChatPassword(currentPassword, existingHash);
      if (!ok) {
        setErrorMsg('Incorrect password. Please try again.');
        setCurrentPassword('');
        primaryInputRef.current?.focus();
        return;
      }
      onUnlocked?.();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not verify password.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleSetOrChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (mode === 'manage') {
      if (!currentPassword.trim()) {
        setErrorMsg('Enter your current chat password first.');
        return;
      }
      setIsWorking(true);
      try {
        const ok = await verifyChatPassword(currentPassword, existingHash);
        if (!ok) {
          setErrorMsg('Current password is incorrect.');
          setIsWorking(false);
          return;
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not verify current password.');
        setIsWorking(false);
        return;
      }
    }

    const cleanNew = newPassword.trim();
    if (cleanNew.length < 4 || cleanNew.length > 64) {
      setErrorMsg('Password must be 4 to 64 characters.');
      setIsWorking(false);
      return;
    }
    if (cleanNew !== confirmPassword.trim()) {
      setErrorMsg('Passwords do not match.');
      setIsWorking(false);
      return;
    }

    setIsWorking(true);
    try {
      const hash = await hashChatPassword(cleanNew);
      await onSaveHash?.(hash);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save chat password.');
    } finally {
      setIsWorking(false);
    }
  };

  const handleRemoveLock = async () => {
    setErrorMsg(null);
    if (!currentPassword.trim()) {
      setErrorMsg('Enter your current chat password to remove the lock.');
      primaryInputRef.current?.focus();
      return;
    }

    setIsWorking(true);
    try {
      const ok = await verifyChatPassword(currentPassword, existingHash);
      if (!ok) {
        setErrorMsg('Current password is incorrect.');
        return;
      }
      await onSaveHash?.('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not remove chat password.');
    } finally {
      setIsWorking(false);
    }
  };

  const title =
    mode === 'unlock'
      ? 'Unlock chat'
      : mode === 'manage'
        ? 'Manage chat password'
        : 'Set chat password';

  return (
    <motion.div
      variants={backdropVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isWorking) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-lock-title"
    >
      <motion.div
        variants={modalSheetVariants}
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#1B1418] border border-sky-100 dark:border-stone-800 p-5 space-y-4 shadow-lg"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-full bg-gradient-to-br from-sky-100 to-pink-100 dark:from-rose-950/60 dark:to-[#23191E] flex items-center justify-center text-pink-600 dark:text-rose-400 shrink-0">
              {mode === 'unlock' ? <Lock className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <h2 id="chat-lock-title" className="text-base font-semibold text-slate-900 dark:text-stone-50 truncate">
                {title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-stone-400 truncate">
                @{otherUser.username}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isWorking}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-slate-500 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {mode === 'unlock' ? (
          <form onSubmit={handleUnlockSubmit} className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl bg-sky-50/70 dark:bg-[#120D10] border border-sky-100 dark:border-stone-800 p-3">
              <Avatar src={otherUser.avatarUrl} name={otherUser.displayName} size="sm" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900 dark:text-stone-100 truncate">
                  {otherUser.displayName}
                </p>
                <p className="text-xs text-slate-500 dark:text-stone-400">
                  Enter your chat password to open messages.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="unlock-chat-password" className="text-xs font-medium text-slate-700 dark:text-stone-300">
                Chat password
              </label>
              <div className="relative">
                <input
                  ref={primaryInputRef}
                  id="unlock-chat-password"
                  type={showCurrent ? 'text' : 'password'}
                  autoComplete="off"
                  maxLength={64}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full rounded-xl border border-sky-200 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((p) => !p)}
                  aria-label={showCurrent ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-stone-200"
                >
                  {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {errorMsg && (
              <p role="alert" className="text-xs text-pink-700 dark:text-rose-400">
                {errorMsg}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={isWorking}
                className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isWorking}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-pink-600 hover:bg-pink-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                <Unlock className="h-4 w-4" />
                <span>{isWorking ? 'Unlocking…' : 'Unlock chat'}</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSetOrChangeSubmit} className="space-y-3.5">
            <p className="text-xs text-slate-500 dark:text-stone-400 leading-relaxed">
              Only you need this password on your account to open this chat and view its preview.
            </p>

            {mode === 'manage' && (
              <div className="space-y-1.5">
                <label htmlFor="current-chat-password" className="text-xs font-medium text-slate-700 dark:text-stone-300">
                  Current password
                </label>
                <div className="relative">
                  <input
                    ref={primaryInputRef}
                    id="current-chat-password"
                    type={showCurrent ? 'text' : 'password'}
                    autoComplete="off"
                    maxLength={64}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full rounded-xl border border-sky-200 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent((p) => !p)}
                    aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-stone-200"
                  >
                    {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="new-chat-password" className="text-xs font-medium text-slate-700 dark:text-stone-300">
                {mode === 'manage' ? 'New password' : 'Password (4–64 chars)'}
              </label>
              <div className="relative">
                <input
                  ref={mode === 'set' ? primaryInputRef : undefined}
                  id="new-chat-password"
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  maxLength={64}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Choose a password"
                  className="w-full rounded-xl border border-sky-200 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((p) => !p)}
                  aria-label={showNew ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-stone-200"
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="confirm-chat-password" className="text-xs font-medium text-slate-700 dark:text-stone-300">
                Confirm password
              </label>
              <input
                id="confirm-chat-password"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={64}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full rounded-xl border border-sky-200 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] px-3.5 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
              />
            </div>

            {errorMsg && (
              <p role="alert" className="text-xs text-pink-700 dark:text-rose-400">
                {errorMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-sky-100 dark:border-stone-800">
              {mode === 'manage' ? (
                <button
                  type="button"
                  onClick={() => void handleRemoveLock()}
                  disabled={isWorking}
                  className="px-3 py-2 rounded-xl text-xs font-medium text-pink-700 dark:text-rose-400 hover:bg-pink-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  Remove lock
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isWorking}
                  className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isWorking}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-pink-600 hover:bg-pink-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>{isWorking ? 'Saving…' : mode === 'manage' ? 'Update password' : 'Set password'}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </motion.div>
    </motion.div>
  );
}

interface DeleteChatModalProps {
  otherUser: UserPublicProfile;
  onClose: () => void;
  onConfirmDelete: () => Promise<void>;
}

export function DeleteChatModal({
  otherUser,
  onClose,
  onConfirmDelete,
}: DeleteChatModalProps) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, isDeleting]);

  const handleConfirm = async () => {
    setErrorMsg(null);
    setIsDeleting(true);
    try {
      await onConfirmDelete();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete chat.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <motion.div
      variants={backdropVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDeleting) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-chat-title"
    >
      <motion.div
        variants={modalSheetVariants}
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#1B1418] border border-sky-100 dark:border-stone-800 p-5 space-y-4 shadow-lg"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-pink-50 dark:bg-rose-950/60 flex items-center justify-center text-pink-600 dark:text-rose-400 shrink-0">
              <Trash2 className="h-5 w-5" />
            </div>
            <div>
              <h2 id="delete-chat-title" className="text-base font-semibold text-slate-900 dark:text-stone-50">
                Delete chat?
              </h2>
              <p className="text-xs text-slate-500 dark:text-stone-400">
                @{otherUser.username}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-slate-500 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm text-slate-600 dark:text-stone-300 leading-relaxed">
          This removes the conversation with <span className="font-medium text-slate-900 dark:text-stone-100">{otherUser.displayName}</span> from your inbox and clears earlier messages from your view.
        </p>

        {errorMsg && (
          <p role="alert" className="text-xs text-pink-700 dark:text-rose-400">
            {errorMsg}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-sky-100 dark:border-stone-800">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={isDeleting}
            className="px-5 py-2.5 rounded-xl bg-pink-600 hover:bg-pink-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            {isDeleting ? 'Deleting…' : 'Delete chat'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
