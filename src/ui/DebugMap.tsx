import { useEffect, useRef } from 'react';

/**
 * Hosts the 2D city debug map. The map itself is plain TypeScript, loaded lazily so it
 * stays out of the main bundle; React only provides the container.
 */
export function DebugMap() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    let dispose: (() => void) | undefined;
    const seed = new URLSearchParams(window.location.search).get('seed') ?? '1';

    void import('../debug/topDownView').then(({ mountTopDownView }) => {
      const container = containerRef.current;
      if (disposed || !container) return;
      const view = mountTopDownView(container, seed, (next) => {
        // Keep the seed in the URL so a reload or a shared link shows the same city.
        const url = new URL(window.location.href);
        url.searchParams.set('seed', next);
        window.history.replaceState(null, '', url);
      });
      dispose = () => view.dispose();
    });

    return () => {
      disposed = true;
      dispose?.();
    };
  }, []);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}
