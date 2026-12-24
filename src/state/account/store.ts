import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  friendlyMessage,
  type AccountBackend,
  type AccountUser,
  type SignUpInput,
} from './backend';
import type { DriveRecord, NewDrive } from './drives';
import { checkEmail, checkName, checkPassword } from './validate';

/**
 * Who is signed in and their drives, for the React screens to read. All calls to the
 * backend go through here, so the screens never deal with the network directly.
 *
 * A drive finished while signed out is kept in memory (not saved anywhere) as
 * `unsavedDrive`, so signing in from the trip-complete screen can still save it.
 */

export type AccountStatus = 'loading' | 'signedOut' | 'signedIn';
export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

export interface AccountState {
  status: AccountStatus;
  recovery: 'none' | 'required' | 'complete';
  user: AccountUser | null;
  drives: DriveRecord[];
  drivesLoading: boolean;
  /** True while a sign-in, sign-up or sign-out request is going. */
  busy: boolean;
  /** A problem to show on the form or dashboard, in plain words. */
  error: string | null;
  /** Something good to tell the user (e.g. "check your email"). */
  notice: string | null;
  /** How saving the last finished drive went. */
  saveState: SaveState;
  unsavedDrive: NewDrive | null;
}

export interface Account {
  store: StoreApi<AccountState>;
  kind: AccountBackend['kind'];
  /** Reads who is signed in when the page loads. Call once. */
  start(): Promise<void>;
  signUp(input: SignUpInput): Promise<boolean>;
  signIn(email: string, password: string): Promise<boolean>;
  signOut(): Promise<void>;
  sendPasswordReset(email: string): Promise<boolean>;
  updatePassword(password: string, confirmation: string): Promise<boolean>;
  dismissRecovery(): void;
  /** Saves a finished drive if signed in; otherwise keeps it for after sign-in. */
  recordDrive(drive: NewDrive): Promise<void>;
  /** Tries saving the last drive again after a failure. */
  retrySave(): Promise<void>;
  reloadDrives(): Promise<void>;
  clearMessages(): void;
}

export function createAccount(backend: AccountBackend): Account {
  const store = createStore<AccountState>()(() => ({
    status: 'loading',
    recovery: 'none',
    user: null,
    drives: [],
    drivesLoading: false,
    busy: false,
    error: null,
    notice: null,
    saveState: 'idle',
    unsavedDrive: null,
  }));
  const get = store.getState;
  const set = store.setState;

  // A failed save from one account must never be retried under another account.
  let pendingOwner: string | null = null;
  let userGeneration = 0;
  const isCurrent = (userId: string): boolean => get().user?.id === userId;

  const reloadDrives = async (): Promise<void> => {
    const user = get().user;
    if (!user) return;
    const generation = userGeneration;
    set({ drivesLoading: true });
    try {
      const drives = await backend.listDrives(user.id);
      // Ignore the answer if someone else signed in meanwhile.
      if (isCurrent(user.id) && generation === userGeneration)
        set({ drives, drivesLoading: false });
    } catch (error) {
      if (isCurrent(user.id) && generation === userGeneration)
        set({ drivesLoading: false, error: friendlyMessage(error) });
    }
  };

  const saveUnsaved = async (): Promise<void> => {
    const { user, unsavedDrive } = get();
    if (!user || !unsavedDrive || get().saveState === 'saving') return;
    if (pendingOwner && pendingOwner !== user.id) return;
    pendingOwner = user.id;
    const generation = userGeneration;
    set({ saveState: 'saving' });
    try {
      const saved = await backend.addDrive(unsavedDrive, user.id);
      if (!isCurrent(user.id) || generation !== userGeneration) return;
      // Avoid a duplicate if the list reload already picked it up.
      const others = get().drives.filter((d) => d.id !== saved.id);
      pendingOwner = null;
      set({ drives: [...others, saved], unsavedDrive: null, saveState: 'saved' });
    } catch {
      if (isCurrent(user.id) && generation === userGeneration) set({ saveState: 'failed' });
    }
  };

  /** One place that reacts to signing in or out, whoever caused it. */
  const applyUser = async (user: AccountUser | null): Promise<void> => {
    const before = get().user;
    if (before?.id === user?.id && get().status !== 'loading') {
      if (user) set({ user }); // same person, maybe a new name
      return;
    }
    userGeneration++;
    if (pendingOwner && pendingOwner !== user?.id) {
      pendingOwner = null;
      set({ unsavedDrive: null, saveState: 'idle' });
    }
    if (!user) {
      set({
        status: 'signedOut',
        user: null,
        drives: [],
        drivesLoading: false,
        saveState: 'idle',
        recovery: 'none',
      });
      return;
    }
    set({ status: 'signedIn', user, drives: [], drivesLoading: false, recovery: 'none' });
    await saveUnsaved();
    await reloadDrives();
  };

  backend.onUserChange((user, recovery) => {
    void applyUser(user);
    if (recovery && user) set({ recovery: 'required', error: null, notice: null });
  });

  /** Runs a form request: busy while it goes, a friendly error if it fails. */
  const attempt = async (work: () => Promise<void>): Promise<boolean> => {
    set({ busy: true, error: null, notice: null });
    try {
      await work();
      set({ busy: false });
      return true;
    } catch (error) {
      set({ busy: false, error: friendlyMessage(error) });
      return false;
    }
  };
  const invalid = (...problems: Array<string | null>): boolean => {
    const problem = problems.find((p) => p !== null) ?? null;
    if (problem) set({ error: problem, notice: null });
    return problem !== null;
  };

  return {
    store,
    kind: backend.kind,

    async start() {
      try {
        await applyUser(await backend.getUser());
      } catch {
        set({ status: 'signedOut' });
      }
    },

    async signUp(input) {
      if (invalid(checkName(input.name), checkEmail(input.email), checkPassword(input.password))) {
        return false;
      }
      return attempt(async () => {
        const result = await backend.signUp(input);
        if (result.status === 'signedIn') await applyUser(result.user);
        else set({ notice: 'Check your email for a link to confirm your account, then sign in.' });
      });
    },

    async signIn(email, password) {
      if (invalid(checkEmail(email), password ? null : 'Enter your password.')) return false;
      return attempt(async () => applyUser(await backend.signIn(email, password)));
    },

    async signOut() {
      await attempt(async () => {
        await backend.signOut();
        await applyUser(null);
      });
    },

    async sendPasswordReset(email) {
      if (invalid(checkEmail(email))) return false;
      return attempt(async () => {
        await backend.sendPasswordReset(email);
        set({ notice: 'If that email has an account, a reset link is on its way.' });
      });
    },

    async updatePassword(password, confirmation) {
      if (get().recovery !== 'required' || !get().user || get().busy) return false;
      if (
        invalid(
          checkPassword(password),
          password === confirmation ? null : 'Passwords do not match.',
        )
      ) {
        return false;
      }
      const userId = get().user?.id;
      return attempt(async () => {
        await backend.updatePassword(password);
        if (get().user?.id === userId && get().recovery === 'required') {
          set({ recovery: 'complete' });
        }
      });
    },

    dismissRecovery() {
      if (get().recovery === 'complete') set({ recovery: 'none' });
    },

    async recordDrive(drive) {
      pendingOwner = get().user?.id ?? null;
      set({ unsavedDrive: drive, saveState: 'idle' });
      await saveUnsaved();
    },

    retrySave: saveUnsaved,
    reloadDrives,

    clearMessages() {
      set({ error: null, notice: null });
    },
  };
}
