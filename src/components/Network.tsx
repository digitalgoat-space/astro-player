import { useEffect, useRef, useState } from 'react';
import { ConnectionOkIcon, LowConnectionIcon, NoConnectionIcon, SignalBarsIcon } from '../icons';
import { useVisor, type ConnectionLevel } from '../visor';
import './Network.css';

/** How long the "low" / "back online" toasts stay (reference: 3.2 s). "Offline" stays while offline. */
const TOAST_MS = 3200;

const LABEL: Record<ConnectionLevel, string> = { good: 'Strong', low: 'Weak', off: 'Offline' };

/**
 * Connection indicator (reference .net): signal bars + label under the left of the visor.
 * Strong / Weak come from the Network Information API (effective type, downlink, RTT) and from
 * playback stalls (visor.tsx); with neither measured the label reads "Online" rather than claim
 * a quality it cannot know. Visible with the HUD (strong or weak); stays out only while the
 * connection is lost.
 */
export function NetworkIndicator() {
  const { connection } = useVisor();
  const label = connection.level === 'good' && !connection.measured ? 'Online' : LABEL[connection.level];
  return (
    <div className="astro-network" data-level={connection.level} role="status" aria-label={`Connection: ${label}`}>
      <SignalBarsIcon className="astro-network-bars" />
      <span className="astro-network-label" aria-hidden="true">
        {label}
      </span>
    </div>
  );
}

type Toast = 'off' | 'low' | 'ok' | null;

/**
 * Connection toast (reference .ntoast): announces changes, plus an offline start (it stays while
 * offline). "Back online" follows only a lost connection; weak → strong recovers silently.
 */
export function NetworkToast() {
  const { connection } = useVisor();
  const [toast, setToast] = useState<Toast>(connection.level === 'off' ? 'off' : null);
  const previous = useRef(connection.level);

  useEffect(() => {
    const prev = previous.current;
    previous.current = connection.level;
    if (prev === connection.level) return;
    if (connection.level === 'off') {
      setToast('off');
      return;
    }
    if (prev !== 'off' && connection.level === 'good') {
      setToast(null);
      return;
    }
    setToast(connection.level === 'low' ? 'low' : 'ok');
    const id = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [connection.level]);

  const title = toast === 'off' ? 'No connection' : toast === 'low' ? 'Low connection' : toast === 'ok' ? 'Back online' : '';
  return (
    <div className="astro-network-toast" data-kind={toast ?? undefined} role="status" aria-live="polite">
      {toast === 'off' && <NoConnectionIcon />}
      {toast === 'low' && <LowConnectionIcon />}
      {toast === 'ok' && <ConnectionOkIcon />}
      <span className="astro-network-toast-title">
        {title}
        {toast === 'off' && <span className="astro-network-toast-dots" aria-hidden="true" />}
      </span>
    </div>
  );
}
