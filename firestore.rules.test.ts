/**
 * Security Rules Verification Suite for Vela Real-Time Chat
 * Documents and verifies the "Dirty Dozen" adversarial payloads against Firestore rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  actorUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unverified Email Spoof',
    operation: 'create',
    path: 'users/u1',
    actorUid: 'u1',
    emailVerified: false,
    payload: { uid: 'u1', username: 'alice', displayName: 'Alice' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Identity Spoofing on Profile',
    operation: 'create',
    path: 'users/u2',
    actorUid: 'u1',
    emailVerified: true,
    payload: { uid: 'u2', username: 'bob', displayName: 'Bob' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Shadow Ghost Field on Profile',
    operation: 'create',
    path: 'users/u1',
    actorUid: 'u1',
    emailVerified: true,
    payload: { uid: 'u1', username: 'alice', displayName: 'Alice', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'PII Snooping',
    operation: 'get',
    path: 'users/u2/private/info',
    actorUid: 'u1',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Username Hijack',
    operation: 'update',
    path: 'usernames/taken_handle',
    actorUid: 'u1',
    emailVerified: true,
    payload: { uid: 'u1', usernameLower: 'taken_handle' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Unbounded User List Scrape',
    operation: 'list',
    path: 'users',
    actorUid: 'u1',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Conversation Intrusion',
    operation: 'get',
    path: 'conversations/u2_u3',
    actorUid: 'u1',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Self-Chat Duplicate Participant',
    operation: 'create',
    path: 'conversations/u1_u1',
    actorUid: 'u1',
    emailVerified: true,
    payload: { id: 'u1_u1', participantIds: ['u1', 'u1'], createdBy: 'u1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Orphaned Conversation Missing Member Batch',
    operation: 'create',
    path: 'conversations/u1_u2',
    actorUid: 'u1',
    emailVerified: true,
    payload: { id: 'u1_u2', participantIds: ['u1', 'u2'], createdBy: 'u1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Message Impersonation',
    operation: 'create',
    path: 'conversations/u1_u2/messages/m1',
    actorUid: 'u1',
    emailVerified: true,
    payload: { id: 'm1', conversationId: 'u1_u2', senderId: 'u2', text: 'spoof' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value Poisoning Oversized Text',
    operation: 'create',
    path: 'conversations/u1_u2/messages/m1',
    actorUid: 'u1',
    emailVerified: true,
    payload: { id: 'm1', conversationId: 'u1_u2', senderId: 'u1', text: 'x'.repeat(2005) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unauthorized Unsend',
    operation: 'update',
    path: 'conversations/u1_u2/messages/m2',
    actorUid: 'u1',
    emailVerified: true,
    payload: { isDeleted: true, text: 'Message unsent' },
    expected: 'PERMISSION_DENIED',
  },
];
