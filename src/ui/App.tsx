import { useStore } from 'zustand';
import { appSession } from '../state/app';
import { BreakScreen } from './BreakScreen';
import { DebugMap } from './DebugMap';
import { DriveOverlay } from './DriveOverlay';
import { Scene } from './Scene';
import { SetupScreen } from './SetupScreen';
import { TripComplete } from './TripComplete';

/** Shows the study app, or the 2D city debug map when opened with ?debug=map. */
export function App() {
  return isDebugMapRequested() ? <DebugMap /> : <StudyApp />;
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
  const screen = useStore(session.store, (s) => s.screen);
  return (
    <>
      {(screen === 'setup' || screen === 'driving') && (
        // A new key per screen gives each its own engine (preview vs drive).
        <Scene key={screen} session={session} mode={screen === 'driving' ? 'drive' : 'preview'} />
      )}
      {screen === 'setup' && <SetupScreen session={session} />}
      {screen === 'driving' && <DriveOverlay session={session} />}
      {screen === 'complete' && <TripComplete session={session} />}
      {screen === 'break' && <BreakScreen session={session} />}
    </>
  );
}
