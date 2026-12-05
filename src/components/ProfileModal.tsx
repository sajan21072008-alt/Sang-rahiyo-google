import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { signOut } from 'firebase/auth';
import { Check, Eye, EyeOff, Lock, LogOut, Move, Upload, X, ZoomIn } from 'lucide-react';
import { auth } from '../lib/firebase';
import { backdropVariants, EASE_OUT_EXPO, modalSheetVariants } from '../lib/motion';
import {
  loadImageFileForCrop,
  MAX_AVATAR_URL,
  MAX_BIO,
  MAX_DISPLAY_NAME,
  PRESET_AVATARS,
  renderCroppedAvatarDataUrl,
  USERNAME_REGEX,
} from '../lib/validation';
import {
  checkUsernameAvailability,
  getUserPrivateInfo,
  updateUserProfile,
} from '../services/chatService';
import { UserPublicProfile } from '../types/chat';
import { Avatar } from './Avatar';

interface ProfileModalProps {
  profile: UserPublicProfile;
  googlePhotoUrl: string | null;
  onClose: () => void;
}

const CROP_VIEWPORT_PX = 240;

export function ProfileModal({ profile, googlePhotoUrl, onClose }: ProfileModalProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [username, setUsername] = useState(profile.username);
  const [bio, setBio] = useState(profile.bio);
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl);
  const [isDiscoverable, setIsDiscoverable] = useState(profile.isDiscoverable);
  const [privateEmail, setPrivateEmail] = useState<string>('');

  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  // Interactive crop state
  const [cropImage, setCropImage] = useState<HTMLImageElement | null>(null);
  const [cropZoom, setCropZoom] = useState(1);
  const [cropOffset, setCropOffset] = useState({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    void getUserPrivateInfo(profile.uid)
      .then((info) => {
        if (active && info?.email) {
          setPrivateEmail(info.email);
        }
      })
      .catch(() => {
        // Ignore non-critical read error
      });
    return () => {
      active = false;
    };
  }, [profile.uid]);

  useEffect(() => {
    const trimmed = username.trim();
    if (trimmed.toLowerCase() === profile.usernameLower) {
      setUsernameStatus('idle');
      return;
    }
    if (!USERNAME_REGEX.test(trimmed)) {
      setUsernameStatus('invalid');
      return;
    }

    setUsernameStatus('checking');
    const timer = window.setTimeout(() => {
      void checkUsernameAvailability(trimmed, profile.uid)
        .then(({ available }) => {
          setUsernameStatus(available ? 'available' : 'taken');
        })
        .catch(() => {
          setUsernameStatus('idle');
        });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [username, profile.usernameLower, profile.uid]);

  const clampOffset = (img: HTMLImageElement, zoom: number, x: number, y: number) => {
    const baseScale = Math.max(CROP_VIEWPORT_PX / img.width, CROP_VIEWPORT_PX / img.height);
    const totalScale = baseScale * zoom;
    const drawnW = img.width * totalScale;
    const drawnH = img.height * totalScale;
    const maxOffsetX = Math.max(0, (drawnW - CROP_VIEWPORT_PX) / 2);
    const maxOffsetY = Math.max(0, (drawnH - CROP_VIEWPORT_PX) / 2);
    return {
      x: Math.max(-maxOffsetX, Math.min(maxOffsetX, x)),
      y: Math.max(-maxOffsetY, Math.min(maxOffsetY, y)),
    };
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const loaded = await loadImageFileForCrop(file);
      setCropImage(loaded);
      setCropZoom(1);
      setCropOffset({ x: 0, y: 0 });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load photo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleZoomChange = (nextZoom: number) => {
    setCropZoom(nextZoom);
    if (cropImage) {
      setCropOffset((prev) => clampOffset(cropImage, nextZoom, prev.x, prev.y));
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropImage) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: cropOffset.x,
      origY: cropOffset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.active || !cropImage) return;
    const dx = e.clientX - dragStateRef.current.startX;
    const dy = e.clientY - dragStateRef.current.startY;
    setCropOffset(
      clampOffset(
        cropImage,
        cropZoom,
        dragStateRef.current.origX + dx,
        dragStateRef.current.origY + dy,
      ),
    );
  };

  const handlePointerUp = () => {
    dragStateRef.current.active = false;
  };

  const handleApplyCrop = () => {
    if (!cropImage) return;
    setErrorMsg(null);
    try {
      const result = renderCroppedAvatarDataUrl(
        cropImage,
        CROP_VIEWPORT_PX,
        cropZoom,
        cropOffset.x,
        cropOffset.y,
      );
      setAvatarUrl(result);
      setCropImage(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to crop photo.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedToast(false);

    if (usernameStatus === 'taken') {
      setErrorMsg('That username is already taken.');
      return;
    }
    if (usernameStatus === 'invalid') {
      setErrorMsg('Username must be 3–30 characters using letters, numbers, dots, or underscores.');
      return;
    }

    setIsSaving(true);
    try {
      await updateUserProfile(profile.uid, profile.usernameLower, {
        displayName,
        username,
        bio,
        avatarUrl,
        isDiscoverable,
      });
      setSavedToast(true);
      window.setTimeout(() => onClose(), 360);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (cropImage) {
          setCropImage(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, cropImage]);

  const cropRenderStyle = cropImage
    ? (() => {
        const baseScale = Math.max(
          CROP_VIEWPORT_PX / cropImage.width,
          CROP_VIEWPORT_PX / cropImage.height,
        );
        const totalScale = baseScale * cropZoom;
        const width = cropImage.width * totalScale;
        const height = cropImage.height * totalScale;
        const left = (CROP_VIEWPORT_PX - width) / 2 + cropOffset.x;
        const top = (CROP_VIEWPORT_PX - height) / 2 + cropOffset.y;
        return { width, height, left, top };
      })()
    : null;

  return (
    <motion.div
      variants={backdropVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          if (cropImage) setCropImage(null);
          else onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/40 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-profile-title"
    >
      <motion.div
        variants={modalSheetVariants}
        className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#1B1418] border border-sky-100 dark:border-stone-800 overflow-hidden shadow-lg"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-sky-100 dark:border-stone-800 shrink-0">
          <h2 id="edit-profile-title" className="text-base font-semibold text-slate-900 dark:text-stone-50">
            {cropImage ? 'Adjust profile photo' : 'Edit profile'}
          </h2>
          <button
            type="button"
            onClick={() => {
              if (cropImage) setCropImage(null);
              else onClose();
            }}
            aria-label="Close edit profile"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-slate-500 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {cropImage && cropRenderStyle ? (
            <motion.div
              key="crop-view"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
              className="p-6 space-y-5 flex flex-col items-center overflow-y-auto smooth-scroll"
            >
            <p className="text-xs text-slate-500 dark:text-stone-400 flex items-center gap-1.5">
              <Move className="h-3.5 w-3.5 text-sky-600 dark:text-rose-400" />
              <span>Drag the photo and use zoom to pick which part to show</span>
            </p>

            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              style={{ width: CROP_VIEWPORT_PX, height: CROP_VIEWPORT_PX }}
              className="relative overflow-hidden rounded-2xl bg-slate-950 touch-none select-none cursor-grab active:cursor-grabbing border border-sky-200 dark:border-stone-700"
            >
              <img
                src={cropImage.src}
                alt="Crop preview"
                draggable={false}
                style={{
                  position: 'absolute',
                  width: cropRenderStyle.width,
                  height: cropRenderStyle.height,
                  left: cropRenderStyle.left,
                  top: cropRenderStyle.top,
                  maxWidth: 'none',
                }}
              />
              {/* Circular Framing Overlay */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/90"
                style={{ boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.48)' }}
              />
            </div>

            <div className="w-full max-w-[260px] space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-stone-300">
                <span className="inline-flex items-center gap-1">
                  <ZoomIn className="h-3.5 w-3.5" />
                  <span>Zoom</span>
                </span>
                <span className="font-mono-tabular">{cropZoom.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={cropZoom}
                onChange={(e) => handleZoomChange(Number(e.target.value))}
                className="w-full accent-pink-600 cursor-pointer"
              />
            </div>

            {errorMsg && (
              <p role="alert" className="text-xs text-pink-700 dark:text-rose-400 text-center">
                {errorMsg}
              </p>
            )}

            <div className="w-full flex items-center justify-end gap-2 pt-2 border-t border-sky-100 dark:border-stone-800">
              <button
                type="button"
                onClick={() => setCropImage(null)}
                className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyCrop}
                className="px-5 py-2.5 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold transition-colors"
              >
                Use this crop
              </button>
            </div>
            </motion.div>
          ) : (
            <motion.form
              key="profile-form"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
              onSubmit={handleSubmit}
              className="flex-1 overflow-y-auto smooth-scroll p-5 space-y-5"
            >
            {/* Avatar Section */}
            <div className="flex items-center gap-4">
              <Avatar src={avatarUrl} name={displayName || username} size="xl" />
              <div className="flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 dark:bg-stone-800 hover:bg-sky-100 dark:hover:bg-stone-700 border border-sky-200/70 dark:border-transparent px-3 py-2 text-xs font-medium text-slate-900 dark:text-stone-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload & crop photo</span>
                  </button>
                  {googlePhotoUrl && googlePhotoUrl.length <= MAX_AVATAR_URL && (
                    <button
                      type="button"
                      onClick={() => setAvatarUrl(googlePhotoUrl)}
                      className="rounded-lg border border-pink-200/80 dark:border-stone-700 bg-pink-50/50 dark:bg-transparent px-3 py-2 text-xs font-medium text-slate-700 dark:text-stone-300 hover:bg-pink-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      Use Google photo
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500 dark:text-stone-400">Presets:</span>
                  {PRESET_AVATARS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.label}
                      onClick={() => setAvatarUrl(preset.url)}
                      className={`rounded-full p-0.5 transition-transform ${
                        avatarUrl === preset.url
                          ? 'ring-2 ring-pink-500 scale-105'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={preset.url}
                        alt={preset.label}
                        referrerPolicy="no-referrer"
                        className="h-7 w-7 rounded-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Display Name */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="profile-display-name" className="font-medium text-slate-700 dark:text-stone-300">
                  Display name
                </label>
                <span className="font-mono-tabular text-slate-400">
                  {displayName.length}/{MAX_DISPLAY_NAME}
                </span>
              </div>
              <input
                id="profile-display-name"
                type="text"
                required
                maxLength={MAX_DISPLAY_NAME}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-xl border border-sky-200/80 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] px-3.5 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
              />
            </div>

            {/* Username */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="profile-username" className="font-medium text-slate-700 dark:text-stone-300">
                  Username
                </label>
                <span className="text-xs">
                  {usernameStatus === 'checking' && <span className="text-slate-400">Checking…</span>}
                  {usernameStatus === 'available' && <span className="text-emerald-600 dark:text-emerald-400">Available</span>}
                  {usernameStatus === 'taken' && <span className="text-pink-700 dark:text-rose-400">Already taken</span>}
                  {usernameStatus === 'invalid' && (
                    <span className="text-pink-700 dark:text-rose-400">3–30 chars (a-z, 0-9, ., _)</span>
                  )}
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">@</span>
                <input
                  id="profile-username"
                  type="text"
                  required
                  maxLength={30}
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                  placeholder="username"
                  className="w-full rounded-xl border border-sky-200/80 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] pl-8 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
                />
              </div>
            </div>

            {/* Bio */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="profile-bio" className="font-medium text-slate-700 dark:text-stone-300">
                  Bio
                </label>
                <span className="font-mono-tabular text-slate-400">
                  {bio.length}/{MAX_BIO}
                </span>
              </div>
              <textarea
                id="profile-bio"
                rows={3}
                maxLength={MAX_BIO}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Share a few words about yourself"
                className="w-full resize-none rounded-xl border border-sky-200/80 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] px-3.5 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
              />
            </div>

            {/* Discoverability */}
            <div className="flex items-center justify-between gap-4 rounded-xl border border-sky-100 dark:border-stone-800 bg-gradient-to-r from-sky-50/50 to-pink-50/50 dark:bg-none p-3.5">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-stone-100">
                  {isDiscoverable ? <Eye className="h-4 w-4 text-pink-500" /> : <EyeOff className="h-4 w-4 text-slate-400" />}
                  <span>Appear in people search</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-stone-400">
                  Allow other signed-in users to find your handle and start chats.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isDiscoverable}
                onClick={() => setIsDiscoverable((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  isDiscoverable ? 'bg-pink-600' : 'bg-slate-300 dark:bg-stone-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    isDiscoverable ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Isolated Private Email Display */}
            {privateEmail && (
              <div className="flex items-center justify-between gap-3 text-xs text-slate-500 dark:text-stone-400 px-1">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5" />
                  <span>Private account email (hidden from search)</span>
                </span>
                <span className="truncate max-w-[200px] text-slate-700 dark:text-stone-300">{privateEmail}</span>
              </div>
            )}

            {errorMsg && (
              <p role="alert" className="text-sm text-pink-700 dark:text-rose-400">
                {errorMsg}
              </p>
            )}

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-sky-100 dark:border-stone-800">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  void signOut(auth);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-medium text-pink-600 dark:text-rose-400 hover:bg-pink-50 dark:hover:bg-rose-950/40 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign out</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || usernameStatus === 'taken' || usernameStatus === 'invalid'}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {savedToast ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>Saved</span>
                    </>
                  ) : (
                    <span>{isSaving ? 'Saving…' : 'Save changes'}</span>
                  )}
                </button>
              </div>
            </div>
            </motion.form>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}
