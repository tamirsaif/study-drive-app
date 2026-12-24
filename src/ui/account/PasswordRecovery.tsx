import { useState, type FormEvent } from 'react';
import { useStore } from 'zustand';
import type { Account } from '../../state/account/store';
import { MIN_PASSWORD } from '../../state/account/validate';
import { Modal } from './AuthDialog';

export function PasswordRecovery({ account }: { account: Account }) {
  const { busy, error, recovery } = useStore(account.store);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const close = () => {
    if (busy) return;
    if (recovery === 'complete') account.dismissRecovery();
    else void account.signOut();
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await account.updatePassword(password, confirmation)) {
      setPassword('');
      setConfirmation('');
    }
  };

  if (recovery === 'complete') {
    return (
      <Modal label="Password updated" onClose={close}>
        <h1>Password updated</h1>
        <p className="lead">Your new password is ready. You can continue using Study Drive.</p>
        <button className="start" type="button" onClick={close}>
          Continue
        </button>
      </Modal>
    );
  }

  return (
    <Modal label="Choose a new password" onClose={close}>
      <h1>Choose a new password</h1>
      <p className="lead">Use at least {MIN_PASSWORD} characters.</p>
      <form className="auth-form" onSubmit={(e) => void submit(e)}>
        <label>
          New password
          <input
            type="password"
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          Confirm new password
          <input
            type="password"
            autoComplete="new-password"
            value={confirmation}
            onChange={(e) => setConfirmation(e.target.value)}
            disabled={busy}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="start" type="submit" disabled={busy}>
          {busy ? 'One moment…' : 'Update password'}
        </button>
        <button className="secondary" type="button" disabled={busy} onClick={close}>
          Cancel and sign out
        </button>
      </form>
    </Modal>
  );
}
