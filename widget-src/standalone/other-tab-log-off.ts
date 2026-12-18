import { clearLogOffSession } from '../src/lib/log-off-session';
import { currentSaveStatus, flushRoadmapStore, getBackendKind } from '../src/lib/roadmap-data';
import { dispatchHealthWrites, LOG_OFF_ID_KEY, logOffId, logOffIdAtLoad, ownLogOffHasBegun, safeGetItem, type HealthWritesEvent } from '../src/lib/storage';
import { LOG_OFF_SIGNAL_KEY } from '../src/storage/local-storage-adapter';
import { HIDDEN_CLOUD_STOPPED, HIDDEN_DEVICE_STOPPED } from './stopped-words';

export interface WidgetLogOff {
  hide(): void;
  loggedOff(): void;
}

export function watchLogOff(widgets?: WidgetLogOff): void {
  function stopWatching() {
    window.removeEventListener('storage', check);
    window.removeEventListener('pageshow', check);
  }

  function advance(event: HealthWritesEvent): void {
    const next = dispatchHealthWrites(event);
    if (next?.mode !== 'stopped') return;
    switch (next.phase) {
      case 'saving':
        // RecordSession joins a running pass or starts the waiting one on its own adapter.
        void flushRoadmapStore().then(
          () => advance({ type: currentSaveStatus() === 'saved' ? 'saved' : 'failed' }),
          () => advance({ type: 'failed' }),
        );
        break;
      case 'reload':
        if (widgets) return;
        stopWatching();
        location.reload();
        break;
      case 'deviceStopped':
      case 'cloudStopped': {
        if (widgets) return;
        const notice = document.createElement('p');
        notice.setAttribute('role', 'alert');
        notice.textContent = next.phase === 'cloudStopped' ? HIDDEN_CLOUD_STOPPED : HIDDEN_DEVICE_STOPPED;
        document.documentElement.append(notice);
      }
    }
  }

  function check(event: StorageEvent | PageTransitionEvent): void {
    if ('key' in event ? event.key !== LOG_OFF_SIGNAL_KEY && event.key !== LOG_OFF_ID_KEY : !event.persisted) return;
    if (ownLogOffHasBegun() || typeof document === 'undefined' || !document.body) return;
    const signal = safeGetItem(LOG_OFF_SIGNAL_KEY);
    if (signal === null && logOffId() === logOffIdAtLoad) return;
    if (widgets) widgets.hide();
    else document.body.style.setProperty('display', 'none', 'important');
    advance({ type: 'hide', backend: getBackendKind(), status: currentSaveStatus() });
    if (clearLogOffSession() && signal === null) {
      advance({ type: 'cleared' });
      // The signed-out block can replace the record while its last save finishes.
      if (widgets) {
        stopWatching();
        widgets.loggedOff();
      }
    }
  }

  window.addEventListener('storage', check);
  window.addEventListener('pageshow', check);
}
