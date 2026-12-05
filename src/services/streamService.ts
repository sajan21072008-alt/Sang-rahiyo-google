import { Channel, Event, nsToMs, StreamChat, TimestampNS } from 'stream-chat';
import { auth } from '../lib/firebase';
import { getConversationId } from '../lib/validation';
import { UserPublicProfile } from '../types/chat';

export interface StreamPresenceState {
  online: boolean;
  lastActiveMs?: number;
}

export interface StreamTypingState {
  uid: string;
  startedAtMs: number;
}

export interface StreamSnapshot {
  connected: boolean;
  configured: boolean;
  presenceByUid: Record<string, StreamPresenceState>;
  typingByConvId: Record<string, StreamTypingState>;
  readMsByKey: Record<string, number>;
}

type StreamListener = (snapshot: StreamSnapshot) => void;

let activeClient: StreamChat | null = null;
let connectedUid: string | null = null;
let connectInFlight: Promise<StreamChat | null> | null = null;
let isStreamConfigured = false;
let isStreamConnected = false;

let presenceByUid: Record<string, StreamPresenceState> = {};
let typingByConvId: Record<string, StreamTypingState> = {};
let readMsByKey: Record<string, number> = {};

const listeners = new Set<StreamListener>();
const syncedPresenceUids = new Set<string>();
const ensuredChannelIds = new Set<string>();
const typingPruneTimers = new Map<string, number>();

function emitSnapshot() {
  const snap: StreamSnapshot = {
    connected: isStreamConnected,
    configured: isStreamConfigured,
    presenceByUid: { ...presenceByUid },
    typingByConvId: { ...typingByConvId },
    readMsByKey: { ...readMsByKey },
  };
  listeners.forEach((fn) => fn(snap));
}

export function getStreamSnapshot(): StreamSnapshot {
  return {
    connected: isStreamConnected,
    configured: isStreamConfigured,
    presenceByUid: { ...presenceByUid },
    typingByConvId: { ...typingByConvId },
    readMsByKey: { ...readMsByKey },
  };
}

export function subscribeStreamState(listener: StreamListener): () => void {
  listeners.add(listener);
  listener(getStreamSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

function parseStreamTimeMs(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e14 ? nsToMs(val as TimestampNS) : val;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) ? ms : undefined;
  }
  if (typeof val === 'string' && val) {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : undefined;
  }
  return undefined;
}

function recordUserPresence(user: {
  id?: string;
  online?: boolean;
  last_active?: unknown;
}) {
  if (!user?.id) return;
  const lastActiveMs = parseStreamTimeMs(user.last_active);
  const existing = presenceByUid[user.id];
  const nextOnline = Boolean(user.online);
  const nextLastActive = lastActiveMs ?? existing?.lastActiveMs;

  if (
    existing &&
    existing.online === nextOnline &&
    existing.lastActiveMs === nextLastActive
  ) {
    return;
  }

  presenceByUid = {
    ...presenceByUid,
    [user.id]: {
      online: nextOnline,
      lastActiveMs: nextLastActive,
    },
  };
}

function recordChannelState(channel: Channel) {
  const channelId = channel.id;
  if (!channelId) return;

  const members = channel.state?.members;
  if (members) {
    for (const member of Object.values(members)) {
      if (member.user) {
        recordUserPresence(member.user);
      }
    }
  }

  const reads = channel.state?.read;
  if (reads) {
    for (const [uid, readEntry] of Object.entries(reads)) {
      const ms = parseStreamTimeMs(readEntry?.last_read);
      if (ms !== undefined) {
        const key = `${channelId}:${uid}`;
        if (!readMsByKey[key] || ms > readMsByKey[key]) {
          readMsByKey = { ...readMsByKey, [key]: ms };
        }
      }
    }
  }
}

function scheduleTypingPrune(channelId: string, uid: string) {
  const prev = typingPruneTimers.get(channelId);
  if (prev) {
    window.clearTimeout(prev);
  }
  const timer = window.setTimeout(() => {
    typingPruneTimers.delete(channelId);
    const current = typingByConvId[channelId];
    if (current && current.uid === uid) {
      const next = { ...typingByConvId };
      delete next[channelId];
      typingByConvId = next;
      emitSnapshot();
    }
  }, 7500);
  typingPruneTimers.set(channelId, timer);
}

function attachClientEventListeners(client: StreamChat, selfUid: string) {
  client.on((event: Event) => {
    if (event.type === 'user.presence.changed' || event.type === 'user.updated') {
      if (event.user) {
        recordUserPresence(event.user);
        emitSnapshot();
      }
      return;
    }

    if (event.type === 'connection.recovered' || event.type === 'health.check') {
      isStreamConnected = true;
      emitSnapshot();
      return;
    }

    if (event.type === 'typing.start') {
      const channelId = event.channel_id;
      const uid = event.user?.id;
      if (!channelId || !uid || uid === selfUid) return;
      typingByConvId = {
        ...typingByConvId,
        [channelId]: { uid, startedAtMs: Date.now() },
      };
      scheduleTypingPrune(channelId, uid);
      emitSnapshot();
      return;
    }

    if (event.type === 'typing.stop') {
      const channelId = event.channel_id;
      const uid = event.user?.id;
      if (!channelId || !uid || uid === selfUid) return;
      const existing = typingByConvId[channelId];
      if (existing && existing.uid === uid) {
        const next = { ...typingByConvId };
        delete next[channelId];
        typingByConvId = next;
        emitSnapshot();
      }
      return;
    }

    if (event.type === 'message.read' || event.type === 'notification.mark_read') {
      const channelId = event.channel_id;
      const uid = event.user?.id;
      if (!channelId || !uid) return;
      const ms = parseStreamTimeMs(event.created_at) ?? Date.now();
      const key = `${channelId}:${uid}`;
      readMsByKey = { ...readMsByKey, [key]: ms };
      emitSnapshot();
      return;
    }

    if (event.type === 'message.new' || event.type === 'notification.message_new') {
      const channelId = event.channel_id;
      const uid = event.message?.user?.id;
      if (channelId && uid && typingByConvId[channelId]?.uid === uid) {
        const next = { ...typingByConvId };
        delete next[channelId];
        typingByConvId = next;
        emitSnapshot();
      }
    }
  });
}

async function fetchStreamSession(profile: UserPublicProfile): Promise<{
  configured: boolean;
  apiKey?: string;
  token?: string;
}> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { configured: false };
  const idToken = await fbUser.getIdToken();

  const res = await fetch('/api/stream/session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      displayName: profile.displayName,
      username: profile.username,
      avatarUrl: profile.avatarUrl?.startsWith('https://') ? profile.avatarUrl : '',
    }),
  });

  if (!res.ok) {
    return { configured: false };
  }
  return (await res.json()) as {
    configured: boolean;
    apiKey?: string;
    token?: string;
  };
}

export async function connectStreamUser(
  profile: UserPublicProfile,
): Promise<StreamChat | null> {
  if (activeClient && connectedUid === profile.uid && isStreamConnected) {
    return activeClient;
  }

  if (connectInFlight) {
    return connectInFlight;
  }

  connectInFlight = (async () => {
    try {
      const session = await fetchStreamSession(profile);
      if (!session.configured || !session.apiKey || !session.token) {
        isStreamConfigured = false;
        isStreamConnected = false;
        emitSnapshot();
        return null;
      }

      isStreamConfigured = true;
      const client = StreamChat.getInstance(session.apiKey);

      if (connectedUid && connectedUid !== profile.uid) {
        await client.disconnectUser().catch(() => {});
        connectedUid = null;
      }

      if (activeClient !== client) {
        activeClient = client;
        attachClientEventListeners(client, profile.uid);
      }

      if (client.userID !== profile.uid) {
        const safeImage = profile.avatarUrl?.startsWith('https://')
          ? profile.avatarUrl
          : undefined;
        await client.connectUser(
          {
            id: profile.uid,
            name: profile.displayName,
            ...(safeImage ? { image: safeImage } : {}),
          },
          async () => {
            const refreshed = await fetchStreamSession(profile);
            if (!refreshed.token) {
              throw new Error('Could not refresh Stream session token.');
            }
            return refreshed.token;
          },
        );
      }

      connectedUid = profile.uid;
      isStreamConnected = true;
      presenceByUid = {
        ...presenceByUid,
        [profile.uid]: { online: true, lastActiveMs: Date.now() },
      };

      // Watch existing DM channels for live presence, typing, and read events
      try {
        const channels = await client.queryChannelsAndHydrate({
          filter_conditions: {
            type: 'messaging',
            members: { $in: [profile.uid] },
          },
          sort: [{ field: 'last_message_at', direction: -1 }],
          watch: true,
          presence: true,
          state: true,
          limit: 30,
        });

        for (const ch of channels) {
          if (ch.id) {
            ensuredChannelIds.add(ch.id);
          }
          recordChannelState(ch);
        }
      } catch {
        // Non-fatal initial channel watch failure
      }

      emitSnapshot();
      return client;
    } catch {
      isStreamConnected = false;
      emitSnapshot();
      return null;
    } finally {
      connectInFlight = null;
    }
  })();

  return connectInFlight;
}

export async function disconnectStreamUser(): Promise<void> {
  typingPruneTimers.forEach((t) => window.clearTimeout(t));
  typingPruneTimers.clear();
  syncedPresenceUids.clear();
  ensuredChannelIds.clear();
  presenceByUid = {};
  typingByConvId = {};
  readMsByKey = {};
  isStreamConnected = false;
  isStreamConfigured = false;
  connectedUid = null;

  const client = activeClient;
  activeClient = null;
  if (client) {
    await client.disconnectUser().catch(() => {});
  }
  emitSnapshot();
}

export async function syncStreamUsersPresence(
  users: UserPublicProfile[],
): Promise<void> {
  const client = activeClient;
  if (!client || !isStreamConnected || users.length === 0) return;

  const missing = users.filter((u) => u.uid && !syncedPresenceUids.has(u.uid)).slice(0, 30);
  if (missing.length === 0) return;

  missing.forEach((u) => syncedPresenceUids.add(u.uid));

  const fbUser = auth.currentUser;
  if (fbUser) {
    try {
      const idToken = await fbUser.getIdToken();
      await fetch('/api/stream/presence-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          users: missing.map((u) => ({
            uid: u.uid,
            displayName: u.displayName,
            username: u.username,
            avatarUrl: u.avatarUrl?.startsWith('https://') ? u.avatarUrl : '',
          })),
        }),
      });
    } catch {
      // Non-fatal sync error
    }
  }

  try {
    const resp = await client.queryUsers({
      payload: {
        filter_conditions: { id: { $in: missing.map((u) => u.uid) } },
        presence: true,
        limit: missing.length,
      },
    });
    for (const user of resp.users || []) {
      recordUserPresence(user);
    }
    emitSnapshot();
  } catch {
    // Non-fatal presence query error
  }
}

export async function ensureAndWatchStreamChannel(
  currentUser: UserPublicProfile,
  otherUser: UserPublicProfile,
): Promise<Channel | null> {
  const client = activeClient ?? (await connectStreamUser(currentUser));
  if (!client || !isStreamConnected) return null;

  const channelId = getConversationId(currentUser.uid, otherUser.uid);

  if (!ensuredChannelIds.has(channelId)) {
    const fbUser = auth.currentUser;
    if (!fbUser) return null;
    const idToken = await fbUser.getIdToken();
    const res = await fetch('/api/stream/channel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        otherUid: otherUser.uid,
        otherDisplayName: otherUser.displayName,
        otherUsername: otherUser.username,
        otherAvatarUrl: otherUser.avatarUrl?.startsWith('https://') ? otherUser.avatarUrl : '',
        selfDisplayName: currentUser.displayName,
        selfUsername: currentUser.username,
        selfAvatarUrl: currentUser.avatarUrl?.startsWith('https://') ? currentUser.avatarUrl : '',
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { configured?: boolean };
    if (!data.configured) return null;
    ensuredChannelIds.add(channelId);
  }

  const channel = client.channel('messaging', channelId);
  await channel.watch({ presence: true });
  recordChannelState(channel);
  emitSnapshot();
  return channel;
}

export async function sendStreamTypingStart(channelId: string): Promise<void> {
  const client = activeClient;
  if (!client || !isStreamConnected) return;
  try {
    const channel = client.channel('messaging', channelId);
    if (channel.initialized) {
      await channel.keystroke();
    }
  } catch {
    // Non-fatal typing event error
  }
}

export async function sendStreamTypingStop(channelId: string): Promise<void> {
  const client = activeClient;
  if (!client || !isStreamConnected) return;
  try {
    const channel = client.channel('messaging', channelId);
    if (channel.initialized) {
      await channel.stopTyping();
    }
  } catch {
    // Non-fatal stop-typing error
  }
}

export async function markStreamChannelRead(channelId: string): Promise<void> {
  const client = activeClient;
  if (!client || !isStreamConnected) return;
  try {
    const channel = client.channel('messaging', channelId);
    if (channel.initialized && channel.readEventsEnabled) {
      await channel.markRead();
    }
  } catch {
    // Non-fatal markRead error
  }
}

export async function mirrorStreamMessage(channelId: string, text: string): Promise<void> {
  const client = activeClient;
  if (!client || !isStreamConnected || !text.trim()) return;
  try {
    const channel = client.channel('messaging', channelId);
    if (channel.initialized) {
      await channel.sendMessage({
        message: { text: text.trim().slice(0, 1800) },
      });
    }
  } catch {
    // Firestore remains durable source of truth; ignore transient Stream sync error
  }
}
