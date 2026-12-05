# Vela Security Specification (Payload-First TDD)

## 1. Data Invariants

1. **Identity Integrity**: Every write requires `request.auth != null` and `request.auth.token.email_verified == true`. Users may only create or edit their own `users/{uid}`, `users/{uid}/private/info`, and `usernames/{usernameLower}` claims.
2. **PII Isolation**: Email addresses live exclusively in `/users/{userId}/private/info`, readable and writable only by `request.auth.uid == userId`. Public `/users/{userId}` documents contain zero PII.
3. **Conversation Membership & Master Gate**: Only the two UIDs in `conversation.participantIds` (bounded list of 2 distinct valid UIDs) may read or write a conversation, its `/members/{userId}` state, or its `/messages/{messageId}` stream.
4. **Atomic Sync (`existsAfter` / `getAfter`)**: Creating a conversation requires creating the creator's `/members/{uid}` document in the same batch. Creating a message requires updating the parent conversation's `lastMessageAt` and `lastMessageSenderId` in the same batch.
5. **Immutable Origins & Server Timestamps**: `uid`, `createdBy`, `createdAt`, `senderId`, and `participantIds` cannot be altered after creation. All `createdAt` and `updatedAt` timestamps must equal `request.time`.
6. **Strict Schema & Bounds**: Every document enforces exact key allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update) and explicit `.size()` bounds on every string and list.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Unverified Email Spoof**: Write to `/users/u1` with `email_verified: false` -> `PERMISSION_DENIED`.
2. **Identity Spoofing on Profile**: Create `/users/u2` while authenticated as `u1` -> `PERMISSION_DENIED`.
3. **Shadow Ghost Field on Profile**: Create `/users/u1` with extra field `isAdmin: true` -> `PERMISSION_DENIED`.
4. **PII Snooping**: `get(/users/u2/private/info)` as `u1` -> `PERMISSION_DENIED`.
5. **Username Hijack**: Overwrite `/usernames/taken_name` owned by `u2` while signed in as `u1` -> `PERMISSION_DENIED`.
6. **Unbounded User List Scrape**: `list(/users)` with `limit(100)` (> 30) -> `PERMISSION_DENIED`.
7. **Conversation Intrusion**: `get(/conversations/u2_u3)` as `u1` -> `PERMISSION_DENIED`.
8. **Self-Chat / Duplicate Participant**: Create `/conversations/u1_u1` with `participantIds: ['u1', 'u1']` -> `PERMISSION_DENIED`.
9. **Orphaned Conversation (Missing Member Batch)**: Create `/conversations/u1_u2` without atomic `/members/u1` -> `PERMISSION_DENIED`.
10. **Message Impersonation**: Create `/conversations/u1_u2/messages/m1` with `senderId: 'u2'` while authenticated as `u1` -> `PERMISSION_DENIED`.
11. **Value Poisoning / Oversized Text**: Create message with `text` > 2000 chars or `id` containing invalid characters -> `PERMISSION_DENIED`.
12. **Unauthorized Unsend**: Update message owned by `u2` to `isDeleted: true` while authenticated as `u1` -> `PERMISSION_DENIED`.
