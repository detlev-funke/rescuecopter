// Updateprüfung der installierten App. Ohne Netz passiert einfach nichts, das Spiel startet aus dem Cache.

/** Meldet über onReady, sobald eine neue Version vollständig geladen ist. */
export class Updater {
  private reg: ServiceWorkerRegistration | null = null;
  constructor(private onReady: () => void) {
    if (!('serviceWorker' in navigator)) return;
    // Der Start prüft von selbst, danach beim Zurückkehren in die App und sobald wieder Netz da ist
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
      this.reg = r;
      this.watch(r.installing); this.ready();
      r.addEventListener('updatefound', () => this.watch(r.installing));
    }).catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.check(); });
    addEventListener('online', () => this.check());
  }
  check() { if (navigator.onLine) this.reg?.update().catch(() => {}); }
  private watch(w: ServiceWorker | null) { w?.addEventListener('statechange', () => this.ready()); }
  // Beim allerersten Laden gibt es noch keine alte Version, die abzulösen wäre
  private ready() { if (this.reg?.waiting && navigator.serviceWorker.controller) this.onReady(); }
  /** Neue Version übernehmen und neu laden */
  apply() {
    const w = this.reg?.waiting;
    if (!w) { location.reload(); return; }
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    w.postMessage('übernehmen');
  }
}
