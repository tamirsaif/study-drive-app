import { useEffect, useRef } from 'react';

/**
 * Hosts the single-street night test (?lab=street). The lab is plain TypeScript,
 * loaded lazily so none of it (or its assets) ends up in the main app's download;
 * React only provides the container.
 */
export function StreetLab() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    let dispose: (() => void) | undefined;
    void import('../lab/street/streetLab').then(({ mountStreetLab }) => {
      const container = containerRef.current;
      if (disposed || !container) return;
      const lab = mountStreetLab(container);
      dispose = () => lab.dispose();
    });
    return () => {
      disposed = true;
      dispose?.();
    };
  }, []);

  return <div ref={containerRef} style={{ width: '100%', height: '100%', background: '#000' }} />;
}
