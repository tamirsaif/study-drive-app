import type { KeyValueStorage } from '../persistence';
import {
  AccountError,
  type AccountBackend,
  type AccountUser,
  type SignUpInput,
  type SignUpResult,
} from './backend';
import type { DriveRecord, NewDrive } from './drives';

/**
 * Demo accounts kept in this browser's localStorage. Used in development when Supabase
 * isn't set up in .env.local, and by the tests (with fake storage). It is not secure:
 * anyone using this browser can read it. Passwords are stored only as a hash, so at
 * least they aren't lying around in plain text.
 */

export const DEMO_KEY = 'studyDrive.demoAccounts';

interface DemoUser extends AccountUser {
  passwordHash: string;
}

interface DemoData {
  users: DemoUser[];
  drives: Record<string, DriveRecord[]>;
  currentUserId: string | null;
}

export function createDemoBackend(
  storage: KeyValueStorage,
  makeId: () => string = () => crypto.randomUUID(),
): AccountBackend {
  const listeners = new Set<(user: AccountUser | null) => void>();

  const read = (): DemoData => {
    try {
      const raw = storage.getItem(DEMO_KEY);
      const data = raw ? (JSON.parse(raw) as Partial<DemoData>) : {};
      return {
        users: Array.isArray(data.users) ? data.users : [],
        drives: typeof data.drives === 'object' && data.drives ? data.drives : {},
        currentUserId: typeof data.currentUserId === 'string' ? data.currentUserId : null,
      };
    } catch {
      return { users: [], drives: {}, currentUserId: null };
    }
  };
  const write = (data: DemoData): void => {
    try {
      storage.setItem(DEMO_KEY, JSON.stringify(data));
    } catch {
      throw new AccountError("Couldn't save in this browser (storage is full or blocked).");
    }
  };
  const publicUser = ({ id, email, name }: DemoUser): AccountUser => ({ id, email, name });
  const announce = (user: AccountUser | null): void => {
    for (const listener of listeners) listener(user);
  };
  const signedIn = (data: DemoData): DemoUser => {
    const user = data.users.find((u) => u.id === data.currentUserId);
    if (!user) throw new AccountError('Please sign in first.');
    return user;
  };

  return {
    kind: 'demo',

    async getUser() {
      const data = read();
      const user = data.users.find((u) => u.id === data.currentUserId);
      return user ? publicUser(user) : null;
    },

    onUserChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async signUp({ email, password, name }: SignUpInput): Promise<SignUpResult> {
      const data = read();
      const key = email.trim().toLowerCase();
      if (data.users.some((u) => u.email === key)) {
        throw new AccountError('There is already an account with that email. Try signing in.');
      }
      const user: DemoUser = {
        id: makeId(),
        email: key,
        name: name.trim(),
        passwordHash: await hash(key, password),
      };
      write({ ...data, users: [...data.users, user], currentUserId: user.id });
      announce(publicUser(user));
      return { status: 'signedIn', user: publicUser(user) };
    },

    async signIn(email, password) {
      const data = read();
      const key = email.trim().toLowerCase();
      const user = data.users.find((u) => u.email === key);
      if (!user || user.passwordHash !== (await hash(key, password))) {
        throw new AccountError('That email and password don’t match.');
      }
      write({ ...data, currentUserId: user.id });
      announce(publicUser(user));
      return publicUser(user);
    },

    async signOut() {
      write({ ...read(), currentUserId: null });
      announce(null);
    },

    async sendPasswordReset() {
      throw new AccountError('Demo accounts can’t reset passwords. Make a new demo account.');
    },

    async updatePassword() {
      throw new AccountError('Demo accounts can’t reset passwords.');
    },

    async listDrives(userId) {
      const data = read();
      if (signedIn(data).id !== userId) throw new AccountError('Your account changed. Try again.');
      return data.drives[userId] ?? [];
    },

    async addDrive(drive: NewDrive, userId) {
      const data = read();
      const user = signedIn(data);
      if (user.id !== userId) throw new AccountError('Your account changed. Try again.');
      const record: DriveRecord = { ...drive, id: makeId() };
      const mine = [...(data.drives[user.id] ?? []), record];
      write({ ...data, drives: { ...data.drives, [user.id]: mine } });
      return record;
    },
  };
}

/** SHA-256 of email + password, as hex. The email acts as a simple salt. */
async function hash(email: string, password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${email}\n${password}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
