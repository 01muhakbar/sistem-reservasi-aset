/**
 * Lightweight cross-tab and in-tab realtime sync signal for schedules, venues, and branding.
 */

const CHANNEL_NAME = 'baruga_realtime_sync_v1';
const STORAGE_KEY = 'baruga_realtime_sync_ping';

export type SyncTopic = 'schedules' | 'venues' | 'branding' | 'auth' | 'all';

export function emitRealtimeSync(topic: SyncTopic = 'all'): void {
  if (typeof window === 'undefined') return;
  const payload = { topic, ts: Date.now() };

  try {
    window.dispatchEvent(new CustomEvent('systemDataUpdated', { detail: payload }));
  } catch {
    // Ignore event errors
  }

  try {
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // Ignore BroadcastChannel errors on restricted browsers
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function subscribeRealtimeSync(onSync: (topic: SyncTopic) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleCustomEvent = (e: Event) => {
    const detail = (e as CustomEvent<{ topic?: SyncTopic }>).detail;
    onSync(detail?.topic || 'all');
  };

  const handleStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      const parsed = JSON.parse(e.newValue) as { topic?: SyncTopic };
      onSync(parsed?.topic || 'all');
    } catch {
      onSync('all');
    }
  };

  let channel: BroadcastChannel | null = null;
  try {
    if ('BroadcastChannel' in window) {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event) => {
        const topic = (event.data as { topic?: SyncTopic })?.topic || 'all';
        onSync(topic);
      };
    }
  } catch {
    channel = null;
  }

  window.addEventListener('systemDataUpdated', handleCustomEvent);
  window.addEventListener('storage', handleStorage);

  return () => {
    window.removeEventListener('systemDataUpdated', handleCustomEvent);
    window.removeEventListener('storage', handleStorage);
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
    }
  };
}
