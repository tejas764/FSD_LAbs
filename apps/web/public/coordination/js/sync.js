// This console replays mutations locally. Community damage reports use a separate server-backed queue.
export class SyncEngine {
  constructor(db) {
    this.db = db;
    this.isSimulatedOffline = false;
    this.isSyncing = false;
    for (const event of ['online', 'offline']) window.addEventListener(event, () => this.update());
  }
  get isOnline() { return navigator.onLine && !this.isSimulatedOffline; }
  setSimulatedOffline(value) { this.isSimulatedOffline = value; this.update(); }
  async update() {
    const pending = await this.db.getPendingSync();
    window.dispatchEvent(new CustomEvent('resqnet:connectivity', { detail: {
      isOnline: this.isOnline, isSimulated: this.isSimulatedOffline, pendingCount: pending.length,
    } }));
    if (pending.length && this.isOnline) await this.syncPendingData();
  }
  async syncPendingData() {
    if (this.isSyncing || !this.isOnline) return;
    this.isSyncing = true;
    let processed = 0;
    try {
      let batch = await this.db.getPendingSync();
      while (this.isOnline && batch.length) {
        for (const item of batch) {
          if (!this.isOnline) break;
          if (await this.db.simulateItem(item.queueId)) processed++;
        }
        batch = await this.db.getPendingSync();
      }
      if (processed) window.resqApp.changed(false);
    } catch (error) {
      window.resqApp.showToast('Local replay paused', error.message, 'danger');
    } finally { this.isSyncing = false; }
  }
}
