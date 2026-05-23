/**
 * OfflineIndicator — small persistent banner shown at the bottom of the
 * viewport when the browser is offline.
 *
 * Uses `role="status"` + `aria-live="polite"` so screen readers announce the
 * transition to/from offline state without interrupting the user. The banner
 * is removed from the DOM when online so it has no rendering cost during
 * normal usage.
 */
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-md border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm text-amber-200 shadow-lg backdrop-blur-sm"
    >
      <span aria-hidden="true">⚠️ </span>
      You&rsquo;re offline. Changes may not sync until your connection is restored.
    </div>
  );
}
