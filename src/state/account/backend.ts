import type { DriveRecord, NewDrive } from './drives';

/**
 * Where accounts and drives live. The app uses Supabase when it's set up in
 * .env.local; otherwise (in development) a demo store kept in this browser. Tests use
 * the demo store with fake storage. The rest of the app only sees this interface.
 */

export interface AccountUser {
  id: string;
  email: string;
  /** The name you gave when signing up. */
  name: string;
}

export interface SignUpInput {
  email: string;
  password: string;
  name: string;
}

/** Some Supabase projects ask you to confirm your email before you can sign in. */
export type SignUpResult = { status: 'signedIn'; user: AccountUser } | { status: 'checkEmail' };

export interface AccountBackend {
  /** 'demo' accounts exist only in this browser; the UI says so. */
  readonly kind: 'supabase' | 'demo';
  /** The user signed in when the page loaded, if any. */
  getUser(): Promise<AccountUser | null>;
  /** Called when someone signs in or out (also from another tab). Returns an unsubscribe. */
  onUserChange(listener: (user: AccountUser | null, recovery?: boolean) => void): () => void;
  signUp(input: SignUpInput): Promise<SignUpResult>;
  signIn(email: string, password: string): Promise<AccountUser>;
  signOut(): Promise<void>;
  sendPasswordReset(email: string): Promise<void>;
  updatePassword(password: string): Promise<void>;
  /** Pass the expected account so a session change can't read or write another person's drives. */
  listDrives(userId: string): Promise<DriveRecord[]>;
  addDrive(drive: NewDrive, userId: string): Promise<DriveRecord>;
}

/** An error whose message is fine to show the user as-is. */
export class AccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountError';
  }
}

/** A message for the user from anything thrown: ours as-is, anything else generic. */
export function friendlyMessage(error: unknown): string {
  if (error instanceof AccountError) return error.message;
  return 'Something went wrong. Check your connection and try again.';
}
