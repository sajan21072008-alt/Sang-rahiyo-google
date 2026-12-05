import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  formatFirebaseAuthError,
  GoogleAuthFriendlyError,
  signInWithGooglePopupOrFallback,
  signInWithGoogleRedirectOnly,
} from '../lib/firebase';
import { EASE_OUT_EXPO } from '../lib/motion';

interface AuthScreenProps {
  initialError?: GoogleAuthFriendlyError | null;
}

export function AuthScreen({ initialError }: AuthScreenProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [authError, setAuthError] = useState<GoogleAuthFriendlyError | null>(initialError ?? null);

  useEffect(() => {
    if (initialError && !initialError.ignored && initialError.message) {
      setAuthError(initialError);
    }
  }, [initialError]);

  const handleGoogleSignIn = async () => {
    if (isLoading) return;
    setAuthError(null);
    setIsLoading(true);
    try {
      const { redirectStarted } = await signInWithGooglePopupOrFallback();
      if (redirectStarted) {
        return;
      }
    } catch (err) {
      const formatted = formatFirebaseAuthError(err);
      if (!formatted.ignored && formatted.message) {
        setAuthError(formatted);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleRedirectFallback = async () => {
    if (isLoading) return;
    setAuthError(null);
    setIsLoading(true);
    try {
      await signInWithGoogleRedirectOnly();
    } catch (err) {
      const formatted = formatFirebaseAuthError(err);
      if (!formatted.ignored && formatted.message) {
        setAuthError(formatted);
      }
      setIsLoading(false);
    }
  };

  const currentHref = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
      className="min-h-dvh bg-gradient-to-br from-white via-sky-50 to-pink-50 dark:bg-none dark:bg-[#120D10] text-slate-900 dark:text-stone-50 flex flex-col"
    >
      <header className="w-full max-w-5xl mx-auto px-6 py-5 flex items-center justify-between gap-8 border-b border-sky-100/90 dark:border-stone-800/80">
        <span className="text-xl font-semibold tracking-tight text-slate-900 dark:text-stone-50 whitespace-nowrap shrink-0">
          Sang Rahiyo
        </span>
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          onClick={() => void handleGoogleSignIn()}
          disabled={isLoading}
          className="px-4 py-2 rounded-lg bg-pink-600 hover:bg-pink-700 text-white text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isLoading ? 'Signing in…' : 'Sign in'}
        </motion.button>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-6 py-12 lg:py-20 flex flex-col justify-center">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: EASE_OUT_EXPO }}
          className="w-full rounded-2xl border border-sky-100 dark:border-stone-800 bg-white/90 dark:bg-[#1B1418] p-8 sm:p-12 space-y-10 shadow-xs"
        >
          <div className="max-w-2xl space-y-4">
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-balance leading-[1.15] text-slate-900 dark:text-stone-50">
              Stay close, in every quiet moment.
            </h1>
            <p className="text-base text-slate-600 dark:text-stone-400 leading-relaxed max-w-xl">
              Private real-time messaging made for closeness—share daily notes, instant replies, and heartfelt reactions on Sang Rahiyo.
            </p>
          </div>

          <div className="space-y-3">
            <motion.button
              type="button"
              whileHover={{ scale: 1.015 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => void handleGoogleSignIn()}
              disabled={isLoading}
              className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-center gap-3 rounded-xl bg-pink-600 hover:bg-pink-700 text-white px-6 py-3 text-sm font-semibold transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              <span>{isLoading ? 'Connecting with Google…' : 'Continue with Google'}</span>
              <ArrowRight className="h-4 w-4" />
            </motion.button>

            <p className="text-xs text-slate-500 dark:text-stone-400 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-sky-600 dark:text-rose-400 shrink-0" />
              <span>Private and secured with Google Sign-In</span>
            </p>

            {authError?.message && (
              <div
                role="alert"
                className="rounded-xl border border-pink-200 dark:border-rose-900/60 bg-pink-50/80 dark:bg-rose-950/30 p-3.5 space-y-2.5 max-w-xl"
              >
                <p className="text-sm text-pink-800 dark:text-rose-300 leading-relaxed">
                  {authError.message}
                </p>
                {(authError.suggestNewTab || authError.suggestRedirect) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {authError.suggestNewTab && (
                      <a
                        href={currentHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-[#1B1418] border border-pink-200 dark:border-rose-800 px-3 py-1.5 text-xs font-semibold text-pink-700 dark:text-rose-300 hover:bg-pink-50 dark:hover:bg-rose-950/60 transition-colors"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open in new tab
                      </a>
                    )}
                    {authError.suggestRedirect && (
                      <button
                        type="button"
                        onClick={() => void handleRedirectFallback()}
                        disabled={isLoading}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white dark:bg-[#1B1418] border border-pink-200 dark:border-rose-800 px-3 py-1.5 text-xs font-semibold text-pink-700 dark:text-rose-300 hover:bg-pink-50 dark:hover:bg-rose-950/60 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Sign in via redirect
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-8 border-t border-sky-100 dark:border-stone-800 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-xl bg-sky-50/80 dark:bg-[#120D10] border border-sky-100 dark:border-stone-800 p-4 space-y-1 transition-transform duration-200 hover:-translate-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                01. Find your person
              </p>
              <p className="text-xs text-slate-600 dark:text-stone-400 leading-relaxed">
                Search privately by @username or display name.
              </p>
            </div>
            <div className="rounded-xl bg-pink-50/80 dark:bg-[#120D10] border border-pink-100 dark:border-stone-800 p-4 space-y-1 transition-transform duration-200 hover:-translate-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                02. Real-time chat
              </p>
              <p className="text-xs text-slate-600 dark:text-stone-400 leading-relaxed">
                Live typing presence, replies, and heart reactions.
              </p>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#120D10] border border-sky-100 dark:border-stone-800 p-4 space-y-1 transition-transform duration-200 hover:-translate-y-0.5">
              <p className="text-sm font-semibold text-slate-900 dark:text-stone-100">
                03. Daily notes
              </p>
              <p className="text-xs text-slate-600 dark:text-stone-400 leading-relaxed">
                Update your profile photo, bio, and short note anytime.
              </p>
            </div>
          </div>
        </motion.div>
      </main>
    </motion.div>
  );
}
