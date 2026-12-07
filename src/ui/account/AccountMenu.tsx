import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { Account } from '../../state/account/store';
import { openPanel } from './panel';

/**
 * The account button in the top corner of the home screen: "Sign in" when signed
 * out; your name when signed in, opening a small menu with the dashboard and sign out.
 */
export function AccountMenu({ account }: { account: Account }) {
  const { status, user } = useStore(account.store);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close the menu on a click anywhere else, or on Escape.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (status === 'loading') return null;
  if (!user) {
    return (
      <div className="account-corner">
        <button type="button" className="account-button" onClick={() => openPanel('signIn')}>
          Sign in
        </button>
      </div>
    );
  }

  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  return (
    <div className="account-corner" ref={ref}>
      <button
        type="button"
        className="account-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="avatar" aria-hidden="true">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        {user.name}
      </button>
      {open && (
        <div className="account-menu" role="menu">
          <p className="account-email">{user.email}</p>
          <button type="button" role="menuitem" onClick={choose(() => openPanel('dashboard'))}>
            My dashboard
          </button>
          <button type="button" role="menuitem" onClick={choose(() => void account.signOut())}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
