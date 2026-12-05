import { useEffect, useState } from 'react';
import type { ContainerSnapshot } from '../types/container';
import { verdantBrowserContainer } from '../verdant/browserContainer';

export type StreamConnectionState = 'connecting' | 'live' | 'reconnecting';

export interface UseVerdantContainerResult {
  snapshot: ContainerSnapshot | null;
  connection: StreamConnectionState;
  lastFrameAt: string | null;
  errorMessage: string | null;
}

/**
 * Pure client-side React hook bound directly to the in-browser VerdantBrowserContainer.
 * Zero HTTP /api/* polling, zero EventSource/SSE server dependency.
 */
export function useVerdantContainer(): UseVerdantContainerResult {
  const [snapshot, setSnapshot] = useState<ContainerSnapshot | null>(() =>
    verdantBrowserContainer.getSnapshot(),
  );
  const [connection, setConnection] = useState<StreamConnectionState>('live');
  const [lastFrameAt, setLastFrameAt] = useState<string | null>(() => new Date().toISOString());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const unsubscribe = verdantBrowserContainer.subscribe((next) => {
      if (!active) return;
      setSnapshot(next);
      setLastFrameAt(next.generatedAt);
      setConnection('live');
    });

    void verdantBrowserContainer.start().catch((err) => {
      if (!active) return;
      setErrorMessage(err instanceof Error ? err.message : 'Browser runtime initialization error');
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return { snapshot, connection, lastFrameAt, errorMessage };
}
