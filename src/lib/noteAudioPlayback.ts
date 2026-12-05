import { resolveNoteSongAudioUrl } from '../services/chatService';

export interface PlayableNoteAudio {
  noteSongPreviewUrl?: string;
  noteSongClipStart?: number;
  noteSongClipEnd?: number;
}

export interface ActiveAudioHandle {
  stop: () => void;
}

export async function startNoteAudioPlayback(
  item: PlayableNoteAudio,
  callbacks: {
    onStarted?: () => void;
    onEnded: () => void;
  },
): Promise<ActiveAudioHandle | null> {
  const rawUrl = item.noteSongPreviewUrl;
  if (!rawUrl) return null;

  const resolvedUrl = await resolveNoteSongAudioUrl(rawUrl);
  if (!resolvedUrl) {
    callbacks.onEnded();
    return null;
  }

  const isUploadedClip = rawUrl.startsWith('clip://');
  const clipStart = isUploadedClip ? 0 : Math.max(0, item.noteSongClipStart ?? 0);
  const clipEnd = isUploadedClip ? 30 : Math.max(clipStart + 1, item.noteSongClipEnd ?? 30);

  const audio = new Audio(resolvedUrl);
  let stopped = false;

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    audio.pause();
    audio.onended = null;
    audio.onerror = null;
    audio.ontimeupdate = null;
    audio.onloadedmetadata = null;
  };

  audio.onended = () => {
    cleanup();
    callbacks.onEnded();
  };

  audio.onerror = () => {
    cleanup();
    callbacks.onEnded();
  };

  if (!isUploadedClip && (clipStart > 0 || clipEnd < 30)) {
    audio.onloadedmetadata = () => {
      if (stopped) return;
      if (clipStart > 0 && clipStart < (audio.duration || 30)) {
        audio.currentTime = clipStart;
      }
    };
    audio.ontimeupdate = () => {
      if (stopped) return;
      if (audio.currentTime >= clipEnd) {
        cleanup();
        callbacks.onEnded();
      }
    };
  }

  try {
    await audio.play();
    if (!isUploadedClip && clipStart > 0 && audio.readyState >= 1) {
      audio.currentTime = clipStart;
    }
    callbacks.onStarted?.();
  } catch {
    cleanup();
    callbacks.onEnded();
    return null;
  }

  return {
    stop: cleanup,
  };
}
