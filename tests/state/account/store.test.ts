import { describe, expect, it } from 'vitest';
import { createDemoBackend } from '../../../src/state/account/demoBackend';
import type { NewDrive } from '../../../src/state/account/drives';
import { createAccount } from '../../../src/state/account/store';
import { MemoryStorage } from '../fakes';

const DRIVE: NewDrive = {
  startedAt: 1_800_000_000_000,
  plannedMinutes: 25,
  studiedSeconds: 1500,
  distanceKm: 9.5,
  completed: true,
  city: 'bayside',
  timeOfDay: 'night',
  weather: 'rain',
  traffic: 'light',
  route: 'normal',
};

function setup(storage = new MemoryStorage()) {
  let n = 0;
  const account = createAccount(createDemoBackend(storage, () => `id-${++n}`));
  return { storage, account, state: () => account.store.getState() };
}

const ME = { name: 'Sam', email: 'Sam@Example.com', password: 'correct horse' };

describe('account store', () => {
  it('starts signed out, then signs up and in', async () => {
    const { account, state } = setup();
    await account.start();
    expect(state().status).toBe('signedOut');
    expect(await account.signUp(ME)).toBe(true);
    expect(state().status).toBe('signedIn');
    expect(state().user).toMatchObject({ name: 'Sam', email: 'sam@example.com' });
  });

  it('checks the form before asking the backend', async () => {
    const { account, state } = setup();
    await account.start();
    expect(await account.signUp({ ...ME, password: 'short' })).toBe(false);
    expect(state().error).toMatch(/at least 8/);
    expect(await account.signIn('not-an-email', 'x')).toBe(false);
    expect(state().error).toMatch(/valid email/);
  });

  it('rejects a wrong password and a second account with the same email', async () => {
    const { account, state } = setup();
    await account.start();
    await account.signUp(ME);
    await account.signOut();
    expect(state().status).toBe('signedOut');
    expect(await account.signUp(ME)).toBe(false);
    expect(state().error).toMatch(/already an account/);
    expect(await account.signIn(ME.email, 'wrong password')).toBe(false);
    expect(state().error).toMatch(/don’t match/);
    expect(await account.signIn('sam@example.com', ME.password)).toBe(true);
  });

  it('saves drives to the signed-in account and keeps them per person', async () => {
    const { storage, account, state } = setup();
    await account.start();
    await account.signUp(ME);
    await account.recordDrive(DRIVE);
    expect(state().saveState).toBe('saved');
    expect(state().drives).toHaveLength(1);

    await account.signOut();
    await account.signUp({ name: 'Alex', email: 'alex@example.com', password: 'another one' });
    expect(state().drives).toHaveLength(0);

    // A fresh page load (same storage) finds Alex still signed in, and Sam's drive kept.
    await account.signOut();
    const again = setup(storage);
    await again.account.start();
    await again.account.signIn(ME.email, ME.password);
    expect(again.state().drives.map((d) => d.distanceKm)).toEqual([9.5]);
  });

  it('keeps a drive finished while signed out and saves it on sign-in', async () => {
    const { account, state } = setup();
    await account.start();
    await account.signUp(ME);
    await account.signOut();
    await account.recordDrive(DRIVE);
    expect(state().unsavedDrive).not.toBeNull();
    expect(state().saveState).toBe('idle');
    await account.signIn(ME.email, ME.password);
    expect(state().unsavedDrive).toBeNull();
    expect(state().saveState).toBe('saved');
    expect(state().drives).toHaveLength(1);
  });

  it('reports a failed save so it can be retried', async () => {
    const storage = new MemoryStorage();
    const { account, state } = setup(storage);
    await account.start();
    await account.signUp(ME);
    const realSet = storage.setItem.bind(storage);
    storage.setItem = () => {
      throw new Error('full');
    };
    await account.recordDrive(DRIVE);
    expect(state().saveState).toBe('failed');
    storage.setItem = realSet;
    await account.retrySave();
    expect(state().saveState).toBe('saved');
    expect(state().drives).toHaveLength(1);
  });
});
