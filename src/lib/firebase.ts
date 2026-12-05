import { FirebaseError, initializeApp } from 'firebase/app';
import {
  Auth,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  signInWithPopup,
  signInWithRedirect,
  User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

function createResilientAuth(): Auth {
  try {
    return initializeAuth(app, {
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
        inMemoryPersistence,
      ],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createResilientAuth();
export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('profile');
googleProvider.addScope('email');
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export interface GoogleAuthFriendlyError {
  message: string;
  code: string;
  suggestNewTab: boolean;
  suggestRedirect: boolean;
  ignored: boolean;
}

export function formatFirebaseAuthError(err: unknown): GoogleAuthFriendlyError {
  const code =
    err instanceof FirebaseError
      ? err.code
      : typeof (err as { code?: unknown })?.code === 'string'
        ? String((err as { code?: unknown }).code)
        : '';
  const rawMessage = err instanceof Error ? err.message : 'Unable to sign in right now.';
  const inIframe = isEmbeddedInIframe();

  if (code === 'auth/cancelled-popup-request' || rawMessage.includes('cancelled-popup-request')) {
    return {
      code: code || 'auth/cancelled-popup-request',
      message: '',
      suggestNewTab: false,
      suggestRedirect: false,
      ignored: true,
    };
  }

  if (code === 'auth/popup-closed-by-user' || rawMessage.includes('popup-closed-by-user')) {
    return {
      code: code || 'auth/popup-closed-by-user',
      message: 'Sign-in window was closed before completing. Click below whenever you are ready.',
      suggestNewTab: inIframe,
      suggestRedirect: !inIframe,
      ignored: false,
    };
  }

  if (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    rawMessage.includes('popup-blocked')
  ) {
    return {
      code: code || 'auth/popup-blocked',
      message: inIframe
        ? 'Your browser blocked the Google sign-in popup inside this preview. Allow popups or open Sang Rahiyo in a new tab to sign in.'
        : 'Your browser blocked the sign-in popup. Allow popups or continue with redirect sign-in below.',
      suggestNewTab: inIframe,
      suggestRedirect: !inIframe,
      ignored: false,
    };
  }

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('unauthorized-domain')) {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      code: 'auth/unauthorized-domain',
      message: `Google Sign-In is not authorized for "${host}". Add this domain in Firebase Console -> Authentication -> Settings -> Authorized domains.`,
      suggestNewTab: false,
      suggestRedirect: false,
      ignored: false,
    };
  }

  if (code === 'auth/web-storage-unsupported' || code === 'auth/internal-error') {
    return {
      code,
      message: inIframe
        ? 'Browser storage or third-party cookies are restricted in this embedded view. Open Sang Rahiyo in a new tab to sign in with Google.'
        : 'Browser storage is restricted. Enable cookies/storage and try again.',
      suggestNewTab: inIframe,
      suggestRedirect: !inIframe,
      ignored: false,
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      message: 'Network error while connecting to Google Sign-In. Check your internet connection and retry.',
      suggestNewTab: false,
      suggestRedirect: false,
      ignored: false,
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      code,
      message: 'This Google account has been disabled for this app.',
      suggestNewTab: false,
      suggestRedirect: false,
      ignored: false,
    };
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return {
      code,
      message: 'An account already exists with this email using a different sign-in provider.',
      suggestNewTab: false,
      suggestRedirect: false,
      ignored: false,
    };
  }

  return {
    code,
    message: rawMessage,
    suggestNewTab: inIframe,
    suggestRedirect: !inIframe,
    ignored: false,
  };
}

export async function signInWithGooglePopupOrFallback(): Promise<{
  user: User | null;
  redirectStarted: boolean;
}> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return { user: result.user, redirectStarted: false };
  } catch (err) {
    const code = err instanceof FirebaseError ? err.code : '';
    const canFallbackToRedirect =
      !isEmbeddedInIframe() &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment');
    if (canFallbackToRedirect) {
      await signInWithRedirect(auth, googleProvider);
      return { user: null, redirectStarted: true };
    }
    throw err;
  }
}

export async function signInWithGoogleRedirectOnly(): Promise<void> {
  await signInWithRedirect(auth, googleProvider);
}

export async function checkGoogleRedirectResult(): Promise<{
  user: User | null;
  error: GoogleAuthFriendlyError | null;
}> {
  try {
    const res = await getRedirectResult(auth);
    return { user: res?.user ?? null, error: null };
  } catch (err) {
    const formatted = formatFirebaseAuthError(err);
    if (formatted.ignored) {
      return { user: null, error: null };
    }
    return { user: null, error: formatted };
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration. Firestore client is offline.');
    }
  }
}

void testConnection();
