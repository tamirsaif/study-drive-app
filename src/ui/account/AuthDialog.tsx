import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { Account } from '../../state/account/store';
import { MIN_PASSWORD } from '../../state/account/validate';
import { openPanel, type AccountPanel } from './panel';

/** Sign in, create an account, or ask for a password reset email: one card, three modes. */
export function AuthDialog({
  account,
  mode,
}: {
  account: Account;
  mode: Extract<AccountPanel, 'signIn' | 'signUp' | 'reset'>;
}) {
  const { busy, error, notice } = useStore(account.store);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const switchTo = (next: AccountPanel) => {
    account.clearMessages();
    openPanel(next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let ok = false;
    if (mode === 'signUp') ok = await account.signUp({ name, email, password });
    else if (mode === 'signIn') ok = await account.signIn(email, password);
    else await account.sendPasswordReset(email);
    // Close once signed in. A sign-up that needs an email confirmation stays open
    // to show its notice.
    if (ok && account.store.getState().status === 'signedIn') openPanel(null);
  };

  const title =
    mode === 'signUp'
      ? 'Create your account'
      : mode === 'signIn'
        ? 'Welcome back'
        : 'Reset password';
  return (
    <Modal onClose={() => switchTo(null)} label={title}>
      <h1>{title}</h1>
      <p className="lead">
        {mode === 'reset'
          ? 'We’ll email you a link to choose a new password.'
          : 'Your drives, study time and streaks, saved to your account.'}
      </p>
      {account.kind === 'demo' && (
        <p className="demo-note">
          Demo mode: accounts are kept in this browser only, until Supabase is set up.
        </p>
      )}
      <form className="auth-form" onSubmit={(e) => void submit(e)} noValidate>
        {mode === 'signUp' && (
          <label>
            Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="nickname"
              autoFocus
            />
          </label>
        )}
        <label>
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            autoFocus={mode !== 'signUp'}
          />
        </label>
        {mode !== 'reset' && (
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
              placeholder={mode === 'signUp' ? `At least ${MIN_PASSWORD} characters` : undefined}
            />
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="form-notice" role="status">
            {notice}
          </p>
        )}
        <button type="submit" className="start" disabled={busy}>
          {busy
            ? 'One moment…'
            : mode === 'signUp'
              ? 'Create account'
              : mode === 'signIn'
                ? 'Sign in'
                : 'Send reset link'}
        </button>
      </form>
      <p className="auth-switch">
        {mode === 'signIn' ? (
          <>
            New here?{' '}
            <button type="button" className="link" onClick={() => switchTo('signUp')}>
              Create an account
            </button>
            {' · '}
            <button type="button" className="link" onClick={() => switchTo('reset')}>
              Forgot password?
            </button>
          </>
        ) : (
          <>
            Already have an account?{' '}
            <button type="button" className="link" onClick={() => switchTo('signIn')}>
              Sign in
            </button>
          </>
        )}
      </p>
    </Modal>
  );
}

/** A centred card over a dimmed background; Escape or a click outside closes it. */
export function Modal({
  onClose,
  label,
  wide = false,
  children,
}: {
  onClose: () => void;
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  // Escape closes it wherever the focus is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={`card modal-card${wide ? ' wide' : ''}`}>
        <button type="button" className="modal-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
        {children}
      </div>
    </div>
  );
}
