import { MAX_SONG_ARTIST, MAX_SONG_TITLE, MAX_SONG_URL, sanitizeHttpsUrl } from '../lib/validation';

export interface ItunesTrack {
  trackId: number;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  previewUrl: string;
}

interface RawItunesItem {
  trackId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  previewUrl?: string;
}

export async function searchItunesTracks(
  term: string,
  signal?: AbortSignal,
): Promise<ItunesTrack[]> {
  const cleanTerm = term.trim();
  if (!cleanTerm) return [];

  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(cleanTerm)}&media=music&entity=song&limit=12`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error('Could not reach iTunes right now.');
  }

  const data = (await res.json()) as { results?: RawItunesItem[] };
  const rows = Array.isArray(data.results) ? data.results : [];

  return rows
    .filter((item) => item.trackId && item.trackName && item.artistName && item.previewUrl)
    .map((item) => ({
      trackId: item.trackId!,
      title: String(item.trackName).trim().slice(0, MAX_SONG_TITLE),
      artist: String(item.artistName).trim().slice(0, MAX_SONG_ARTIST),
      album: String(item.collectionName || '').trim(),
      artworkUrl: sanitizeHttpsUrl(item.artworkUrl100 || item.artworkUrl60, MAX_SONG_URL),
      previewUrl: sanitizeHttpsUrl(item.previewUrl, MAX_SONG_URL),
    }))
    .filter((track) => Boolean(track.title && track.previewUrl));
}
