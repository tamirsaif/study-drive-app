import { lazy, Suspense } from 'react';
import { useStore } from 'zustand';
import { appAccount } from '../state/account/accountApp';
import { appSession } from '../state/app';
import { AccountLayer } from './account/AccountLayer';
import { AccountMenu } from './account/AccountMenu';
import { BreakScreen } from './BreakScreen';
import { DebugMap } from './DebugMap';
import { DriveOverlay } from './DriveOverlay';
import { Explorer } from './Explorer';
import { isExploreRequested } from '../state/explore';
import { Scene } from './Scene';
import { HomeScreen } from './HomeScreen';
import { StreetLab } from './StreetLab';
import { TripComplete } from './TripComplete';

// Loaded only when opened, so the study app doesn't download the editor.
const CityEditor = lazy(() => import('./CityEditor'));

/**
 * Shows the study app, the map editor (?editor), the 2D city debug map (?debug=map),
 * the single-street night test (?lab=street) or the explorer for flying round the
 * whole city (?explore).
 */
export function App() {
  if (isDebugMapRequested()) return <DebugMap />;
  if (new URLSearchParams(window.location.search).has('editor')) {
    return (
      <Suspense fallback={null}>
        <CityEditor />
      </Suspense>
    );
  }
  if (new URLSearchParams(window.location.search).get('lab') === 'street') return <StreetLab />;
  if (isExploreRequested()) return <Explorer />;
  return <StudyApp />;
}

/**
 * True when the page was opened with ?debug=map. Allowed in production too so the map
 * can be shown off; it's lazy-loaded, so normal visitors never download it.
 */
function isDebugMapRequested(): boolean {
  return new URLSearchParams(window.location.search).get('debug') === 'map';
}

/** Picks the screen from the session: setup → driving → trip complete (→ break). */
function StudyApp() {
  const session = appSession();
  const account = appAccount();
  const screen = useStore(session.store, (s) => s.screen);
  return (
    <>
      {(screen === 'setup' || screen === 'driving') && (
        // A new key per screen gives each its own engine (preview vs drive).
        <Scene key={screen} session={session} mode={screen === 'driving' ? 'drive' : 'preview'} />
      )}
      {screen === 'setup' && <HomeScreen session={session} />}
      {screen === 'driving' && <DriveOverlay session={session} />}
      {screen === 'complete' && <TripComplete session={session} account={account} />}
      {screen === 'break' && <BreakScreen session={session} />}
      {account && screen === 'setup' && <AccountMenu account={account} />}
      {account && (screen === 'setup' || screen === 'complete') && (
        <AccountLayer account={account} session={session} />
      )}
    </>
  );
}
