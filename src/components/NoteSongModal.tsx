import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Music, Pause, Play, Scissors, Search, Trash2, Upload, X } from 'lucide-react';
import { backdropVariants, modalSheetVariants } from '../lib/motion';
import {
  formatClipSeconds,
  MAX_NOTE,
  MAX_SONG_ARTIST,
  MAX_SONG_TITLE,
} from '../lib/validation';
import { decodeAudioFile, encodeAudioSliceToMp3DataUrl } from '../services/audioClipService';
import { resolveNoteSongAudioUrl, updateUserNote } from '../services/chatService';
import { ItunesTrack, searchItunesTracks } from '../services/itunesService';
import { UserPublicProfile } from '../types/chat';
import { Avatar } from './Avatar';

interface NoteSongModalProps {
  profile: UserPublicProfile;
  onClose: () => void;
}

interface PendingUploadedTrack {
  audioBuffer: AudioBuffer;
  objectUrl: string;
  durationSec: number;
  peaks: number[];
  startSec: number;
}

export function NoteSongModal({ profile, onClose }: NoteSongModalProps) {
  const [note, setNote] = useState(profile.note || '');
  const [noteSongTitle, setNoteSongTitle] = useState(profile.noteSongTitle || '');
  const [noteSongArtist, setNoteSongArtist] = useState(profile.noteSongArtist || '');
  const [noteSongPreviewUrl, setNoteSongPreviewUrl] = useState(profile.noteSongPreviewUrl || '');
  const [noteSongArtworkUrl, setNoteSongArtworkUrl] = useState(profile.noteSongArtworkUrl || '');
  const [itunesClipStart, setItunesClipStart] = useState<number>(profile.noteSongClipStart ?? 0);
  const [itunesClipEnd, setItunesClipEnd] = useState<number>(profile.noteSongClipEnd ?? 30);

  const [pendingUpload, setPendingUpload] = useState<PendingUploadedTrack | null>(null);
  const [isDecodingAudio, setIsDecodingAudio] = useState(false);

  const [songQuery, setSongQuery] = useState('');
  const [songResults, setSongResults] = useState<ItunesTrack[]>([]);
  const [isSearchingSongs, setIsSearchingSongs] = useState(false);
  const [songSearchError, setSongSearchError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingObjectUrlRef = useRef<string | null>(null);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.ontimeupdate = null;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.onloadedmetadata = null;
      audioRef.current = null;
    }
    setPlayingId(null);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopAudio();
      if (pendingObjectUrlRef.current) {
        URL.revokeObjectURL(pendingObjectUrlRef.current);
        pendingObjectUrlRef.current = null;
      }
    };
  }, [onClose]);

  useEffect(() => {
    const q = songQuery.trim();
    if (!q) {
      setSongResults([]);
      setSongSearchError(null);
      setIsSearchingSongs(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsSearchingSongs(true);
      setSongSearchError(null);
      void searchItunesTracks(q, controller.signal)
        .then((tracks) => {
          setSongResults(tracks);
        })
        .catch((err) => {
          if (err instanceof Error && err.name === 'AbortError') return;
          setSongSearchError('Unable to search iTunes right now.');
        })
        .finally(() => {
          setIsSearchingSongs(false);
        });
    }, 260);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [songQuery]);

  const playBoundedUrl = async (
    id: string,
    rawUrl: string,
    startSec: number,
    endSec: number,
  ) => {
    if (playingId === id) {
      stopAudio();
      return;
    }
    stopAudio();

    const resolvedUrl = rawUrl.startsWith('clip://')
      ? await resolveNoteSongAudioUrl(rawUrl)
      : rawUrl;
    if (!resolvedUrl) return;

    const audio = new Audio(resolvedUrl);
    const isClip = rawUrl.startsWith('clip://');
    const boundedStart = isClip ? 0 : Math.max(0, startSec);
    const boundedEnd = isClip ? 30 : Math.max(boundedStart + 1, endSec);

    audio.onended = () => {
      stopAudio();
    };
    audio.onerror = () => {
      stopAudio();
    };
    if (boundedStart > 0 || !isClip) {
      audio.onloadedmetadata = () => {
        if (boundedStart > 0 && boundedStart < (audio.duration || 30)) {
          audio.currentTime = boundedStart;
        }
      };
      audio.ontimeupdate = () => {
        if (audio.currentTime >= boundedEnd) {
          stopAudio();
        }
      };
    }

    audioRef.current = audio;
    setPlayingId(id);
    try {
      await audio.play();
      if (boundedStart > 0 && audio.readyState >= 1) {
        audio.currentTime = boundedStart;
      }
    } catch {
      stopAudio();
    }
  };

  const handleAudioFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setErrorMsg(null);
    stopAudio();
    setIsDecodingAudio(true);

    try {
      const decoded = await decodeAudioFile(file);
      if (pendingObjectUrlRef.current) {
        URL.revokeObjectURL(pendingObjectUrlRef.current);
      }
      const objectUrl = URL.createObjectURL(file);
      pendingObjectUrlRef.current = objectUrl;

      const cleanBaseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      setNoteSongTitle(cleanBaseName.slice(0, MAX_SONG_TITLE) || 'My song');
      setNoteSongArtist('Uploaded clip');
      setNoteSongArtworkUrl('');
      setNoteSongPreviewUrl('');
      setPendingUpload({
        audioBuffer: decoded.audioBuffer,
        objectUrl,
        durationSec: decoded.durationSec,
        peaks: decoded.peaks,
        startSec: 0,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load audio file.');
    } finally {
      setIsDecodingAudio(false);
    }
  };

  const selectItunesTrack = (track: ItunesTrack) => {
    stopAudio();
    if (pendingObjectUrlRef.current) {
      URL.revokeObjectURL(pendingObjectUrlRef.current);
      pendingObjectUrlRef.current = null;
    }
    setPendingUpload(null);
    setNoteSongTitle(track.title);
    setNoteSongArtist(track.artist);
    setNoteSongPreviewUrl(track.previewUrl);
    setNoteSongArtworkUrl(track.artworkUrl);
    setItunesClipStart(0);
    setItunesClipEnd(30);
    setSongQuery('');
    setSongResults([]);
  };

  const clearSong = () => {
    stopAudio();
    if (pendingObjectUrlRef.current) {
      URL.revokeObjectURL(pendingObjectUrlRef.current);
      pendingObjectUrlRef.current = null;
    }
    setPendingUpload(null);
    setNoteSongTitle('');
    setNoteSongArtist('');
    setNoteSongPreviewUrl('');
    setNoteSongArtworkUrl('');
    setItunesClipStart(0);
    setItunesClipEnd(30);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedToast(false);
    setIsSaving(true);
    try {
      let uploadedClipPayload: { audioDataUrl: string; durationSec: number } | null = null;
      let clipStart = itunesClipStart;
      let clipEnd = itunesClipEnd;

      if (pendingUpload) {
        const endSec = Math.min(pendingUpload.durationSec, pendingUpload.startSec + 30);
        uploadedClipPayload = await encodeAudioSliceToMp3DataUrl(
          pendingUpload.audioBuffer,
          pendingUpload.startSec,
          endSec,
        );
        clipStart = 0;
        clipEnd = Math.min(30, uploadedClipPayload.durationSec);
      }

      await updateUserNote(profile.uid, {
        note,
        noteSongTitle,
        noteSongArtist,
        noteSongPreviewUrl,
        noteSongArtworkUrl,
        noteSongClipStart: clipStart,
        noteSongClipEnd: clipEnd,
        uploadedClip: uploadedClipPayload,
      });
      setSavedToast(true);
      window.setTimeout(() => onClose(), 320);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update note.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearAll = async () => {
    setErrorMsg(null);
    setIsSaving(true);
    try {
      stopAudio();
      await updateUserNote(profile.uid, {
        note: '',
        noteSongTitle: '',
        noteSongArtist: '',
        noteSongPreviewUrl: '',
        noteSongArtworkUrl: '',
        noteSongClipStart: 0,
        noteSongClipEnd: 30,
        uploadedClip: null,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not clear note.');
    } finally {
      setIsSaving(false);
    }
  };

  const uploadEndSec = pendingUpload
    ? Math.min(pendingUpload.durationSec, pendingUpload.startSec + 30)
    : 30;
  const uploadMaxStart = pendingUpload ? Math.max(0, pendingUpload.durationSec - 30) : 0;

  return (
    <motion.div
      variants={backdropVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/40 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-song-modal-title"
    >
      <motion.div
        variants={modalSheetVariants}
        className="w-full sm:max-w-md max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#1B1418] border border-sky-100 dark:border-stone-800 overflow-hidden shadow-lg"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-sky-100 dark:border-stone-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar src={profile.avatarUrl} name={profile.displayName} size="xs" />
            <h2 id="note-song-modal-title" className="text-base font-semibold text-slate-900 dark:text-stone-50 truncate">
              Share a note & song
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close note editor"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-slate-500 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto smooth-scroll p-5 space-y-4">
          {/* Status Note Input */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="chat-note-input" className="font-medium text-slate-700 dark:text-stone-300">
                Your note
              </label>
              <span className="font-mono-tabular text-slate-400">
                {note.length}/{MAX_NOTE}
              </span>
            </div>
            <input
              id="chat-note-input"
              type="text"
              autoFocus
              maxLength={MAX_NOTE}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Share a thought for the chat…"
              className="w-full rounded-xl border border-sky-200/80 dark:border-stone-800 bg-sky-50/50 dark:bg-[#120D10] px-3.5 py-2.5 text-sm text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
            />
          </div>

          {/* Music Picker (iTunes Search OR Custom Song Upload + 30s Selector) */}
          <div className="space-y-3 rounded-xl border border-sky-100 dark:border-stone-800 bg-gradient-to-br from-sky-50/60 to-pink-50/60 dark:bg-none dark:bg-[#120D10] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-stone-200">
                <Music className="h-3.5 w-3.5 text-pink-600 dark:text-rose-400" />
                <span>Song on your note</span>
              </span>

              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={audioFileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleAudioFileSelected}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isDecodingAudio}
                  onClick={() => audioFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-white dark:bg-[#1B1418] border border-sky-200 dark:border-stone-700 hover:bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-stone-200 transition-colors whitespace-nowrap"
                >
                  <Upload className="h-3 w-3 text-sky-600 dark:text-rose-400" />
                  <span>{isDecodingAudio ? 'Loading…' : 'Upload song'}</span>
                </button>

                {(noteSongTitle || pendingUpload) && (
                  <button
                    type="button"
                    onClick={clearSong}
                    className="text-xs font-medium text-pink-600 dark:text-rose-400 hover:underline whitespace-nowrap"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            {/* Uploaded Song + Interactive 30s Window Selector */}
            {pendingUpload && (
              <div className="space-y-3 rounded-xl bg-white dark:bg-[#1B1418] border border-pink-100 dark:border-stone-800 p-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-10 w-10 rounded-lg bg-gradient-to-br from-sky-100 to-pink-100 dark:from-rose-950/60 dark:to-[#23191E] flex items-center justify-center text-pink-600 dark:text-rose-400 shrink-0">
                    <Music className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <input
                      type="text"
                      maxLength={MAX_SONG_TITLE}
                      value={noteSongTitle}
                      onChange={(e) => setNoteSongTitle(e.target.value)}
                      placeholder="Song title"
                      className="w-full text-xs font-semibold bg-sky-50/50 dark:bg-[#120D10] border border-sky-100 dark:border-stone-800 rounded-lg px-2 py-1 text-slate-900 dark:text-stone-50 focus:outline-none focus:ring-1 focus:ring-sky-400"
                    />
                    <input
                      type="text"
                      maxLength={MAX_SONG_ARTIST}
                      value={noteSongArtist}
                      onChange={(e) => setNoteSongArtist(e.target.value)}
                      placeholder="Artist name"
                      className="w-full text-[11px] bg-sky-50/50 dark:bg-[#120D10] border border-sky-100 dark:border-stone-800 rounded-lg px-2 py-1 text-slate-600 dark:text-stone-300 focus:outline-none focus:ring-1 focus:ring-sky-400"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void playBoundedUrl(
                        'pending-upload',
                        pendingUpload.objectUrl,
                        pendingUpload.startSec,
                        uploadEndSec,
                      )
                    }
                    aria-label={playingId === 'pending-upload' ? 'Pause selected 30s' : 'Preview selected 30s'}
                    className="h-9 w-9 rounded-full bg-pink-600 hover:bg-pink-700 text-white flex items-center justify-center shrink-0 transition-colors"
                  >
                    {playingId === 'pending-upload' ? (
                      <Pause className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4 ml-0.5" />
                    )}
                  </button>
                </div>

                {/* Waveform & 30-Second Clip Window Picker */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-stone-300">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <Scissors className="h-3 w-3 text-pink-600 dark:text-rose-400" />
                      <span>Select 30-second part</span>
                    </span>
                    <span className="font-mono-tabular text-pink-700 dark:text-rose-300 font-medium">
                      {formatClipSeconds(pendingUpload.startSec)} – {formatClipSeconds(uploadEndSec)} / {formatClipSeconds(pendingUpload.durationSec)}
                    </span>
                  </div>

                  {/* Clickable Waveform Bars */}
                  <div
                    onClick={(e) => {
                      if (uploadMaxStart <= 0) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                      const targetStart = Math.min(uploadMaxStart, Math.max(0, ratio * pendingUpload.durationSec - 15));
                      stopAudio();
                      setPendingUpload((prev) => (prev ? { ...prev, startSec: Math.round(targetStart) } : prev));
                    }}
                    className="relative h-10 rounded-lg bg-sky-50/70 dark:bg-[#120D10] border border-sky-100 dark:border-stone-800 px-1.5 flex items-center gap-[2px] cursor-pointer overflow-hidden"
                    title="Click anywhere on the track to move the 30-second window"
                  >
                    {pendingUpload.peaks.map((peak, idx) => {
                      const barTime = (idx / pendingUpload.peaks.length) * pendingUpload.durationSec;
                      const inWindow = barTime >= pendingUpload.startSec && barTime <= uploadEndSec;
                      return (
                        <div
                          key={idx}
                          style={{ height: `${Math.round(peak * 100)}%` }}
                          className={`flex-1 rounded-full transition-colors ${
                            inWindow
                              ? 'bg-pink-500 dark:bg-rose-400'
                              : 'bg-sky-200 dark:bg-stone-700'
                          }`}
                        />
                      );
                    })}
                  </div>

                  {uploadMaxStart > 0 && (
                    <input
                      type="range"
                      min={0}
                      max={Math.floor(uploadMaxStart)}
                      step={1}
                      value={Math.floor(pendingUpload.startSec)}
                      onChange={(e) => {
                        const nextStart = Number(e.target.value);
                        stopAudio();
                        setPendingUpload((prev) => (prev ? { ...prev, startSec: nextStart } : prev));
                      }}
                      className="w-full accent-pink-600 cursor-pointer"
                    />
                  )}
                </div>
              </div>
            )}

            {/* Existing / Selected iTunes or Saved Song + Trim Picker */}
            {!pendingUpload && noteSongTitle && (
              <div className="space-y-2.5 rounded-xl bg-white dark:bg-[#1B1418] border border-pink-100 dark:border-stone-800 p-2.5">
                <div className="flex items-center gap-3">
                  {noteSongArtworkUrl ? (
                    <img
                      src={noteSongArtworkUrl}
                      alt={`${noteSongTitle} cover`}
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 rounded-lg object-cover shrink-0"
                    />
                  ) : (
                    <div className="h-10 w-10 rounded-lg bg-pink-50 dark:bg-rose-950/50 flex items-center justify-center text-pink-600 shrink-0">
                      <Music className="h-4 w-4" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-stone-50 truncate">
                      {noteSongTitle}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                      {noteSongArtist}
                    </p>
                  </div>
                  {noteSongPreviewUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        void playBoundedUrl(
                          'selected-track',
                          noteSongPreviewUrl,
                          itunesClipStart,
                          itunesClipEnd,
                        )
                      }
                      aria-label={playingId === 'selected-track' ? 'Pause preview' : 'Play preview'}
                      className="h-8 w-8 rounded-full bg-pink-600 hover:bg-pink-700 text-white flex items-center justify-center shrink-0 transition-colors"
                    >
                      {playingId === 'selected-track' ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5 ml-0.5" />
                      )}
                    </button>
                  )}
                </div>

                {noteSongPreviewUrl.startsWith('https://') && (
                  <div className="space-y-1 pt-1 border-t border-sky-100/80 dark:border-stone-800">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-stone-400">
                      <span>Preview range</span>
                      <span className="font-mono-tabular text-pink-700 dark:text-rose-300 font-medium">
                        {formatClipSeconds(itunesClipStart)} – {formatClipSeconds(itunesClipEnd)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[10px] text-slate-500 space-y-0.5">
                        <span>Start ({formatClipSeconds(itunesClipStart)})</span>
                        <input
                          type="range"
                          min={0}
                          max={25}
                          step={1}
                          value={itunesClipStart}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            stopAudio();
                            setItunesClipStart(val);
                            if (itunesClipEnd < val + 5) {
                              setItunesClipEnd(Math.min(30, val + 5));
                            }
                          }}
                          className="w-full accent-sky-600 cursor-pointer"
                        />
                      </label>
                      <label className="text-[10px] text-slate-500 space-y-0.5">
                        <span>End ({formatClipSeconds(itunesClipEnd)})</span>
                        <input
                          type="range"
                          min={5}
                          max={30}
                          step={1}
                          value={itunesClipEnd}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            stopAudio();
                            setItunesClipEnd(val);
                            if (itunesClipStart > val - 5) {
                              setItunesClipStart(Math.max(0, val - 5));
                            }
                          }}
                          className="w-full accent-pink-600 cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-sky-600 dark:text-stone-400" />
              <input
                type="text"
                value={songQuery}
                onChange={(e) => setSongQuery(e.target.value)}
                placeholder="Search iTunes songs or artists…"
                className="w-full rounded-xl border border-sky-200/80 dark:border-stone-800 bg-white dark:bg-[#1B1418] pl-9 pr-8 py-2 text-xs text-slate-900 dark:text-stone-50 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400 dark:focus:ring-rose-500"
              />
              {songQuery && (
                <button
                  type="button"
                  onClick={() => setSongQuery('')}
                  aria-label="Clear song search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {songSearchError && (
              <p className="text-xs text-pink-700 dark:text-rose-400">{songSearchError}</p>
            )}

            {isSearchingSongs && (
              <p className="text-xs text-slate-500 dark:text-stone-400 px-1">Searching iTunes…</p>
            )}

            {songResults.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-sky-100 dark:border-stone-800 bg-white dark:bg-[#1B1418] divide-y divide-sky-100/70 dark:divide-stone-800">
                {songResults.map((track) => {
                  const isPlaying = playingId === `itunes-${track.trackId}`;
                  return (
                    <div
                      key={track.trackId}
                      className="flex items-center gap-2.5 p-2 hover:bg-sky-50/70 dark:hover:bg-[#23191E] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          void playBoundedUrl(
                            `itunes-${track.trackId}`,
                            track.previewUrl,
                            0,
                            30,
                          )
                        }
                        aria-label={isPlaying ? `Pause ${track.title}` : `Preview ${track.title}`}
                        className="relative h-9 w-9 rounded-lg overflow-hidden shrink-0 bg-sky-100 dark:bg-stone-800 flex items-center justify-center group"
                      >
                        {track.artworkUrl ? (
                          <img
                            src={track.artworkUrl}
                            alt={track.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Music className="h-4 w-4 text-slate-500" />
                        )}
                        <span className="absolute inset-0 bg-black/35 flex items-center justify-center text-white opacity-90 group-hover:bg-black/50">
                          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => selectItunesTrack(track)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <p className="text-xs font-semibold text-slate-900 dark:text-stone-50 truncate">
                          {track.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-stone-400 truncate">
                          {track.artist}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => selectItunesTrack(track)}
                        className="rounded-lg bg-pink-600 hover:bg-pink-700 px-2.5 py-1 text-[11px] font-semibold text-white shrink-0 transition-colors whitespace-nowrap"
                      >
                        Add
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {errorMsg && (
            <p role="alert" className="text-sm text-pink-700 dark:text-rose-400">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-sky-100 dark:border-stone-800">
            {(profile.note || profile.noteSongTitle) ? (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleClearAll()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-pink-600 dark:text-rose-400 hover:bg-pink-50 dark:hover:bg-rose-950/40 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Clear note</span>
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-sm font-medium text-slate-600 dark:text-stone-300 hover:bg-sky-50 dark:hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving || isDecodingAudio}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-sm font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {savedToast ? (
                  <>
                    <Check className="h-4 w-4" />
                    <span>Shared</span>
                  </>
                ) : (
                  <span>{isSaving ? 'Saving clip…' : 'Share note'}</span>
                )}
              </button>
            </div>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
