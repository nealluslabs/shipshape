/**
 * useOnlineStatus — React hook that returns the current `navigator.onLine`
 * state and re-renders the consumer when the browser fires `online` or
 * `offline` window events.
 *
 * Intended for global UI affordances (offline banner / indicator) rather than
 * for guarding individual fetch calls — those are short-circuited inside the
 * shared `quietApi` helpers so every quiet* caller benefits automatically.
 */
import { useEffect, useState } from 'react';

function getInitialOnlineState(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(getInitialOnlineState);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
