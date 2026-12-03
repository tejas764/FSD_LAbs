import { BATCH_SIZE, hasCoordinates } from './field.js';

export const DB_NAME = 'resqnet_173';
const LEGACY_DB = 'ResQNetDB';
const IMPORT_KEY = 'lab4:legacy-import';
const OPERATIONS = ['reports', 'teams', 'resources', 'shelters', 'syncQueue', 'auditLogs', 'settings'];
const schema = {
  reports: ['id', ['timestamp', 'severity', 'status', 'syncStatus', 'category']],
  teams: ['id', ['availability', 'assignedZone']],
  resources: ['id', ['category', 'status']],
  shelters: ['id', ['type', 'status']],
  syncQueue: ['queueId', ['status', 'createdAt'], true],
  auditLogs: ['id', ['timestamp'], true],
  settings: ['key', []],
};

export function requestDone(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('The database transaction was interrupted.'));
  });
}
async function transact(db, stores, mode, work) {
  const tx = db.transaction(stores, mode);
  const done = transactionDone(tx);
  try {
    const [result] = await Promise.all([work(tx), done]);
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* Already finished. */ }
    await done.catch(() => {});
    throw error;
  }
}

function normalizeReport(row) {
  const lat = row.latitude ?? row.coords?.[0], lon = row.longitude ?? row.coords?.[1];
  const located = row.locationStatus !== 'pending' && hasCoordinates([lat, lon]);
  const measured = located && row.locationStatus === 'captured' && Number.isFinite(row.accuracy) && row.accuracy >= 0;
  const example = (globalThis.SEED_DATA?.reports || []).some(seed => seed.id === row.id);
  const dataset = example ? 'scenario' : row.isSynthetic ? 'test' : 'operational';
  const time = new Date(row.timestamp);
  return { ...row, timestamp: Number.isFinite(time.getTime()) ? time.toISOString() : row.timestamp,
    latitude: located ? lat : null, longitude: located ? lon : null, coords: located ? [lat, lon] : null,
    accuracy: measured ? row.accuracy : null, locationStatus: measured ? 'captured' : located ? 'manual' : 'pending',
    specialNeeds: Array.isArray(row.specialNeeds) ? row.specialNeeds : [], revision: row.revision || 1,
    dataset, isSynthetic: dataset !== 'operational', syncStatus: dataset === 'operational'
      ? (row.syncStatus === 'synced' ? 'simulated' : row.syncStatus || 'pending') : 'excluded' };
}
function upgrade(db, tx, oldVersion) {
  // The v1 engine and every existing index survive the upgrade.
  if (oldVersion < 2) {
    for (const [name, [keyPath, indexes, autoIncrement = false]] of Object.entries(schema)) {
      const store = db.objectStoreNames.contains(name) ? tx.objectStore(name) : db.createObjectStore(name, { keyPath, autoIncrement });
      for (const key of indexes) if (!store.indexNames.contains(key)) store.createIndex(key, key);
    }
    const reports = tx.objectStore('reports');
    const newIndexes = {
      locationStatus: 'locationStatus',
      dataset: 'dataset', // IndexedDB keys cannot be booleans.
      datasetTime: ['dataset', 'timestamp', 'id'],
      datasetCategoryTime: ['dataset', 'category', 'timestamp', 'id'],
    };
    for (const [name, path] of Object.entries(newIndexes)) if (!reports.indexNames.contains(name)) reports.createIndex(name, path);
    if (!db.objectStoreNames.contains('legacyConflicts')) db.createObjectStore('legacyConflicts', { keyPath: ['store', 'key'] });
    const scan = reports.openCursor();
    scan.onsuccess = () => {
      const cursor = scan.result;
      if (cursor) { cursor.update(normalizeReport(cursor.value)); cursor.continue(); }
    };
  }
}
function openDatabase(name, version, onUpgrade) {
  return new Promise((resolve, reject) => {
    const request = version ? indexedDB.open(name, version) : indexedDB.open(name);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other ResQNet tabs using this database, then reload to finish the upgrade.'));
    };
    request.onupgradeneeded = event => {
      try { onUpgrade(request.result, request.transaction, event.oldVersion); }
      catch (error) { request.transaction.abort(); reject(error); }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}
async function readLegacy() {
  if (indexedDB.databases) {
    try { if (!(await indexedDB.databases()).some(db => db.name === LEGACY_DB)) return null; }
    catch { /* Some browsers allow opening a known database but restrict enumeration. */ }
  }
  let missing = false;
  let legacy;
  try {
    legacy = await openDatabase(LEGACY_DB, null, (_, tx) => { missing = true; tx.abort(); });
  } catch (error) {
    if (missing) return null;
    throw error;
  }
  try {
    const stores = OPERATIONS.filter(name => legacy.objectStoreNames.contains(name));
    if (!stores.length) return null;
    return await transact(legacy, stores, 'readonly', async tx => {
      return Object.fromEntries(await Promise.all(stores.map(async name => [name, await requestDone(tx.objectStore(name).getAll())])));
    });
  } finally { legacy.close(); }
}

function seriesRange({ dataset = 'operational', category, from = '', to = '\uffff' }, after) {
  const prefix = category ? [dataset, category] : [dataset];
  return IDBKeyRange.bound([...prefix, from, ''], after || [...prefix, to, '\uffff'], false, Boolean(after));
}
function queueEntry(action, entity, data) {
  return { action, entity, data, status: 'pending', attempts: 0, createdAt: new Date().toISOString() };
}

export class ResQNetDB {
  static async open() {
    const db = await openDatabase(DB_NAME, 2, upgrade);
    db.onversionchange = () => db.close();
    const engine = new ResQNetDB(db);
    try { await engine.initialize(); return engine; }
    catch (error) { db.close(); throw error; }
  }
  constructor(db) { this.db = db; }

  async initialize() {
    if (await this.get('settings', IMPORT_KEY)) return;
    const source = await readLegacy();
    await transact(this.db, [...OPERATIONS, 'legacyConflicts'], 'readwrite', async tx => {
      const settings = tx.objectStore('settings');
      if (await requestDone(settings.get(IMPORT_KEY))) return; // Another tab finished first.
      let imported = 0, collisions = 0;
      for (const [name, rows] of Object.entries(source || {})) {
        const dest = tx.objectStore(name);
        for (const row of rows) {
          const key = row[dest.keyPath];
          if (await requestDone(dest.getKey(key)) !== undefined) {
            const archive = tx.objectStore('legacyConflicts');
            await requestDone(archive.put({ store: name, key, row }));
            if (!await requestDone(archive.getKey([name, key]))) throw new Error('Legacy conflict verification failed.');
            collisions++;
          } else {
            await requestDone(dest.add(name === 'reports' ? normalizeReport(row) : row));
            if (await requestDone(dest.getKey(key)) === undefined) throw new Error('Legacy transfer verification failed.');
            imported++;
          }
        }
      }
      if (!source) for (const name of ['teams', 'resources', 'shelters']) {
        const store = tx.objectStore(name);
        if (!await requestDone(store.count())) {
          for (const row of globalThis.SEED_DATA?.[name] || []) {
            const linkedExample = name === 'teams' && /RQ-2026-/.test(row.currentAssignment || '');
            store.add(linkedExample ? { ...row, availability: 'Available', operationStatus: 'Standby', currentAssignment: '' } : row);
          }
        }
      }
      const queue = tx.objectStore('syncQueue');
      for (const item of await requestDone(queue.getAll())) {
        const id = item.entity === 'report' ? item.data?.id : item.data?.reportId;
        if (id && (await requestDone(tx.objectStore('reports').get(id)))?.isSynthetic) {
          queue.put({ ...item, status: 'excluded' });
        }
      }
      settings.put({ key: IMPORT_KEY, imported, collisions, completedAt: new Date().toISOString() });
    });
  }
  async access(name, mode, operation) {
    return await transact(this.db, name, mode, tx => requestDone(operation(tx.objectStore(name))));
  }
  async get(name, key) { return await this.access(name, 'readonly', s => s.get(key)); }
  async getAll(name) { return await this.access(name, 'readonly', s => s.getAll()); }
  async put(name, row) { return await this.access(name, 'readwrite', s => s.put(row)); }
  async add(name, row) { return await this.access(name, 'readwrite', s => s.add(row)); }
  async getByIndex(name, key, value) { return await this.access(name, 'readonly', s => s.index(key).getAll(IDBKeyRange.only(value))); }
  async countDataset(dataset) { return await this.access('reports', 'readonly', s => s.index('dataset').count(IDBKeyRange.only(dataset))); }
  async series(filters) {
    return await this.access('reports', 'readonly', s => s.index('datasetTime').getAll(seriesRange(filters)));
  }
  async categories() {
    return await transact(this.db, 'reports', 'readonly', tx => new Promise((resolve, reject) => {
      const scan = tx.objectStore('reports').index('category').openKeyCursor(null, 'nextunique');
      const categories = [];
      scan.onerror = () => reject(scan.error);
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) { resolve(categories); return; }
        categories.push(cursor.key);
        cursor.continue();
      };
    }));
  }
  async page(filters, after = null, size = 25) {
    return await transact(this.db, 'reports', 'readonly', tx => new Promise((resolve, reject) => {
      const index = tx.objectStore('reports').index(filters.category ? 'datasetCategoryTime' : 'datasetTime');
      const scan = index.openCursor(seriesRange(filters, after), 'prev');
      const rows = [];
      let lastKey;
      scan.onerror = () => reject(scan.error);
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) { resolve({ rows, next: null }); return; }
        const r = cursor.value;
        const matches = (!filters.severity || r.severity === filters.severity) && (!filters.status || r.status === filters.status)
          && (!filters.sync || r.syncStatus === filters.sync)
          && (!filters.search || [r.id, r.category, r.description, r.location, r.reporterName].join(' ').toLowerCase().includes(filters.search));
        if (matches) {
          if (rows.length === size) { resolve({ rows, next: lastKey }); return; }
          rows.push(r);
          lastKey = cursor.key;
        }
        cursor.continue();
      };
    }));
  }

  async mutateReport(row, revision = null, remove = false, dispatch = null) {
    const now = new Date().toISOString();
    const stores = ['reports', 'syncQueue', 'auditLogs', 'teams'];
    await transact(this.db, stores, 'readwrite', async tx => {
      const reports = tx.objectStore('reports');
      const previous = await requestDone(reports.get(row.id));
      if (revision !== (previous?.revision ?? null)) throw new Error('This report changed in another view. Reopen the current report before saving.');
      if (remove && !previous) throw new Error('This incident has already been removed.');
      if (dispatch && (!previous || previous.isSynthetic)) throw new Error('Select an operational report to assign a team.');
      const report = normalizeReport({ ...previous, ...row, updatedAt: now, revision: (revision || 0) + 1 });
      if (!report.isSynthetic) report.syncStatus = 'pending';
      const teams = tx.objectStore('teams');
      const queue = tx.objectStore('syncQueue');
      if (previous?.assignedTeamId && (remove || report.status === 'Resolved' || (dispatch && dispatch.teamId !== previous.assignedTeamId))) {
        const formerTeam = await requestDone(teams.get(previous.assignedTeamId));
        if (formerTeam?.assignedReportId === row.id) {
          const released = { ...formerTeam, assignedReportId: null, currentAssignment: '' };
          if (released.availability === 'Deployed') { released.availability = 'Available'; released.operationStatus = 'Standby'; }
          teams.put(released);
          queue.add(queueEntry('RELEASE_TEAM', 'teams', { id: released.id, reportId: report.id }));
        }
      }
      if (dispatch) {
        const team = await requestDone(teams.get(dispatch.teamId));
        if (!team) throw new Error('This team is no longer available.');
        if (team.assignedReportId && team.assignedReportId !== report.id) {
          const former = await requestDone(reports.get(team.assignedReportId));
          if (former?.assignedTeamId === team.id && !former.isSynthetic && former.status !== 'Resolved') {
            const detached = { ...former, assignedTeamId: null, assignedTeamName: null, updatedAt: now, revision: former.revision + 1, syncStatus: 'pending' };
            reports.put(detached);
            queue.add(queueEntry('UPDATE_REPORT', 'report', { id: detached.id, revision: detached.revision }));
          }
        }
        report.status = 'Responding';
        report.assignedTeamId = team.id;
        report.assignedTeamName = team.name;
        teams.put({ ...team, availability: 'Deployed', assignedReportId: report.id, assignedZone: report.location, coords: report.coords || team.coords,
          currentAssignment: 'Assigned to ' + report.id + '. ' + dispatch.orders });
      }
      if (remove) reports.delete(row.id);
      else if (previous) reports.put(report);
      else reports.add(report);
      const action = remove ? 'DELETE_REPORT' : dispatch ? 'DISPATCH_TEAM' : previous ? 'UPDATE_REPORT' : 'CREATE_REPORT';
      if (!report.isSynthetic) {
        tx.objectStore('syncQueue').add(queueEntry(action, 'report', { id: report.id, revision: report.revision }));
        tx.objectStore('auditLogs').add({ timestamp: now, user: 'Field responder', action, details: report.id });
      }
    });
  }
  async insertSynthetic(rows) {
    if (rows.length !== BATCH_SIZE || !rows.every(r => r.isSynthetic && r.dataset === 'test')) throw new Error('Incomplete test dataset.');
    await transact(this.db, 'reports', 'readwrite', async tx => {
      const store = tx.objectStore('reports');
      if (await requestDone(store.index('dataset').count(IDBKeyRange.only('test')))) throw new Error('Clear the existing test dataset before generating a new batch.');
      for (const row of rows) store.add(row); // One commit; a duplicate or quota error aborts the batch.
    });
  }
  async clearSynthetic() {
    return await transact(this.db, 'reports', 'readwrite', async tx => {
      const store = tx.objectStore('reports');
      const keys = await requestDone(store.index('dataset').getAllKeys(IDBKeyRange.only('test')));
      for (const key of keys) store.delete(key);
      return keys.length;
    });
  }
  async getPendingSync() { return await this.getByIndex('syncQueue', 'status', 'pending'); }
  async updateAsset(store, id, action, change, details) {
    return await transact(this.db, [store, 'syncQueue', 'auditLogs'], 'readwrite', async tx => {
      const assets = tx.objectStore(store);
      const current = await requestDone(assets.get(id));
      if (!current) throw new Error('The selected record is no longer available.');
      const updated = change(current);
      assets.put(updated);
      tx.objectStore('syncQueue').add(queueEntry(action, store, updated));
      tx.objectStore('auditLogs').add({ timestamp: new Date().toISOString(), action, details, user: 'Operator' });
      return updated;
    });
  }
  async discardQueued(keys) {
    await transact(this.db, ['syncQueue', 'reports', 'auditLogs'], 'readwrite', async tx => {
      const queue = tx.objectStore('syncQueue'), reports = tx.objectStore('reports');
      let count = 0;
      for (const key of keys) {
        const item = await requestDone(queue.get(key));
        if (!item) continue;
        if (item.entity === 'report' && item.data?.id) {
          const report = await requestDone(reports.get(item.data.id));
          if (report?.syncStatus === 'pending' && report.revision === (item.data.revision ?? 1)) {
            reports.put({ ...report, syncStatus: 'local' });
          }
        }
        queue.delete(key);
        count++;
      }
      tx.objectStore('auditLogs').add({ timestamp: new Date().toISOString(), action: 'CLEAR_QUEUE', details: count + ' queued changes cleared.', user: 'Operator' });
    });
  }
  async simulateItem(key) {
    return await transact(this.db, ['reports', 'syncQueue'], 'readwrite', async tx => {
      const queue = tx.objectStore('syncQueue'), reports = tx.objectStore('reports');
      const item = await requestDone(queue.get(key));
      if (!item) return false;
      if (item.entity === 'report' && item.data?.id) {
        const report = await requestDone(reports.get(item.data.id));
        if (report && !report.isSynthetic && report.revision === (item.data.revision ?? 1)) {
          reports.put({ ...report, syncStatus: 'simulated' });
        }
      }
      queue.delete(key);
      return true;
    });
  }
}
