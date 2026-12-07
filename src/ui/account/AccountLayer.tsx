import { useStore } from 'zustand';
import type { Account } from '../../state/account/store';
import type { Session } from '../../state/session';
import { AuthDialog } from './AuthDialog';
import { Dashboard } from './Dashboard';
import { panelStore } from './panel';

/** Shows whichever account window is open (sign in, sign up, reset, dashboard). */
export function AccountLayer({ account, session }: { account: Account; session: Session }) {
  const panel = useStore(panelStore, (s) => s.panel);
  const status = useStore(account.store, (s) => s.status);
  if (panel === 'dashboard') {
    return status === 'signedIn' ? <Dashboard account={account} session={session} /> : null;
  }
  if (panel) return <AuthDialog key={panel} account={account} mode={panel} />;
  return null;
}
