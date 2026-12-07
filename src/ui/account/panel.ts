import { createStore } from 'zustand/vanilla';

/** Which account window is open over the app, if any. UI state only. */
export type AccountPanel = 'signIn' | 'signUp' | 'reset' | 'dashboard' | null;

export const panelStore = createStore<{ panel: AccountPanel }>()(() => ({ panel: null }));

export function openPanel(panel: AccountPanel): void {
  panelStore.setState({ panel });
}
