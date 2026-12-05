import { Timestamp } from 'firebase/firestore';

// Synchronized verbatim with firebase-blueprint.json
export const ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
export const USERNAME_REGEX = /^[a-zA-Z0-9_.]{3,30}$/;
export const USERNAME_LOWER_REGEX = /^[a-z0-9_.]{3,30}$/;

export const MAX_DISPLAY_NAME = 50;
export const MAX_BIO = 160;
export const MAX_NOTE = 60;
export const MAX_SONG_TITLE = 120;
export const MAX_SONG_ARTIST = 100;
export const MAX_SONG_URL = 500;
export const MAX_CLIP_DATA_URL = 550000;
export const MAX_MESSAGE_TEXT = 2000;
export const MAX_LAST_MESSAGE_TEXT = 500;
export const MAX_REPLY_PREVIEW = 200;
export const MAX_AVATAR_URL = 45000;

export function sanitizeHttpsUrl(raw: string | undefined, maxLen = MAX_SONG_URL): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/^http:\/\//i, 'https://');
  if (!trimmed.startsWith('https://')) return '';
  return trimmed.slice(0, maxLen);
}

export function sanitizeSongPreviewUrl(raw: string | undefined, maxLen = MAX_SONG_URL): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^clip:\/\/[a-zA-Z0-9_\-]+$/.test(trimmed)) {
    return trimmed.slice(0, maxLen);
  }
  return sanitizeHttpsUrl(trimmed, maxLen);
}

export function formatClipSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const PRESET_AVATARS = [
  {
    id: 'roses',
    label: 'Garden Roses',
    url: '/src/assets/images/avatar_romantic_rose_1796392252062.jpg',
  },
  {
    id: 'editorial',
    label: 'Studio Light',
    url: '/src/assets/images/avatar_studio_editorial_1795890085078.jpg',
  },
  {
    id: 'architect',
    label: 'Concrete',
    url: '/src/assets/images/avatar_urban_architect_1795890085073.jpg',
  },
  {
    id: 'ceramic',
    label: 'Stoneware',
    url: '/src/assets/images/avatar_minimal_ceramic_1795890085028.jpg',
  },
] as const;

export const HERO_EDITORIAL_IMAGE = '/src/assets/images/auth_love_editorial_1796392251081.jpg';

export function getConversationId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('_');
}

export function sanitizeHandleBase(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '');
  if (cleaned.length >= 3) {
    return cleaned.slice(0, 22);
  }
  return `user_${cleaned || 'sangrahiyo'}`.slice(0, 22);
}

export function truncateText(value: string, maxLen: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function formatRelativeTime(ts: Timestamp | null | undefined): string {
  if (!ts) return 'now';
  const date = ts.toDate();
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 45) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatMessageClock(ts: Timestamp | null | undefined): string {
  if (!ts) return 'Sending…';
  return ts.toDate().toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatActiveStatus(ts: Timestamp | null | undefined): string {
  if (!ts) return 'Offline';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts.toDate().getTime()) / 1000));
  if (diffSec < 120) return 'Active now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Active ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Active ${diffHr}h ago`;
  return `Active ${ts.toDate().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

export function isRecentlyActive(ts: Timestamp | null | undefined): boolean {
  if (!ts) return false;
  return Date.now() - ts.toDate().getTime() < 120_000;
}

export interface LivePresenceInput {
  online: boolean;
  lastActiveMs?: number;
}

export function isUserOnlineOrActive(
  firestoreTs: Timestamp | null | undefined,
  livePresence?: LivePresenceInput | null,
): boolean {
  if (livePresence) {
    return livePresence.online;
  }
  return isRecentlyActive(firestoreTs);
}

export function formatPresenceStatus(
  firestoreTs: Timestamp | null | undefined,
  livePresence?: LivePresenceInput | null,
): string {
  if (livePresence) {
    if (livePresence.online) return 'Online';
    if (livePresence.lastActiveMs) {
      const diffSec = Math.max(0, Math.floor((Date.now() - livePresence.lastActiveMs) / 1000));
      if (diffSec < 60) return 'Last seen just now';
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) return `Active ${diffMin}m ago`;
      const diffHr = Math.floor(diffMin / 60);
      if (diffHr < 24) return `Active ${diffHr}h ago`;
      return `Active ${new Date(livePresence.lastActiveMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
    }
    return 'Offline';
  }
  return formatActiveStatus(firestoreTs);
}

export async function compressAvatarFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (PNG, JPG, or WebP).');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode the selected image.'));
    el.src = dataUrl;
  });

  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image compression is unavailable in this browser.');
  }

  const minSide = Math.min(img.width, img.height);
  const sx = (img.width - minSide) / 2;
  const sy = (img.height - minSide) / 2;
  ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

  let quality = 0.8;
  let result = canvas.toDataURL('image/jpeg', quality);
  while (result.length > MAX_AVATAR_URL && quality > 0.3) {
    quality -= 0.12;
    result = canvas.toDataURL('image/jpeg', quality);
  }
  if (result.length > MAX_AVATAR_URL) {
    throw new Error('Image is still too large after compression. Choose a smaller photo.');
  }
  return result;
}

export async function loadImageFileForCrop(file: File): Promise<HTMLImageElement> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (PNG, JPG, or WebP).');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode the selected image.'));
    el.src = dataUrl;
  });
}

export function renderCroppedAvatarDataUrl(
  img: HTMLImageElement,
  viewportSize: number,
  zoom: number,
  offsetX: number,
  offsetY: number,
): string {
  const outSize = 160;
  const canvas = document.createElement('canvas');
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image compression is unavailable in this browser.');
  }

  const baseScale = Math.max(viewportSize / img.width, viewportSize / img.height);
  const totalScale = baseScale * zoom;
  const drawnW = img.width * totalScale;
  const drawnH = img.height * totalScale;

  const left = (viewportSize - drawnW) / 2 + offsetX;
  const top = (viewportSize - drawnH) / 2 + offsetY;

  const sx = Math.max(0, Math.min(img.width, -left / totalScale));
  const sy = Math.max(0, Math.min(img.height, -top / totalScale));
  const sSize = Math.min(
    viewportSize / totalScale,
    img.width - sx,
    img.height - sy,
  );

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outSize, outSize);
  ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, outSize, outSize);

  let quality = 0.82;
  let result = canvas.toDataURL('image/jpeg', quality);
  while (result.length > MAX_AVATAR_URL && quality > 0.3) {
    quality -= 0.12;
    result = canvas.toDataURL('image/jpeg', quality);
  }
  if (result.length > MAX_AVATAR_URL) {
    throw new Error('Cropped image is still too large. Try zooming slightly or choosing another photo.');
  }
  return result;
}
