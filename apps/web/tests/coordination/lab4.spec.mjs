import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';

const fix = { latitude: 12.9716, longitude: 77.5946, accuracy: 9 };
const dataset = 'resqnet_173';
async function ready(page, view = 'reports') {
  await page.goto('/#' + view, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}
async function view(page, name) {
  await page.evaluate(name => { location.hash = name; }, name);
  await expect(page.locator('#view-' + name)).toBeVisible();
}
async function stored(page, store = 'reports') {
  return await page.evaluate(async ({ dataset, store }) => {
    const request = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const db = await request(indexedDB.open(dataset));
    try { return await request(db.transaction(store).objectStore(store).getAll()); }
    finally { db.close(); }
  }, { dataset, store });
}
async function fill(page, value = '12') {
  await page.locator('#reporterName').fill('Field observer');
  await page.locator('#peopleAffected').fill(value);
  await page.locator('#reportDescription').fill('Road access is blocked at the crossing.');
}
async function complete(page, count) {
  await expect(page.locator('#analysisStatus')).toContainText('Complete · ' + count + ' records');
}
test('disconnected draft, failed atomic save, CRUD, map and real queue isolation', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(fix);
  await ready(page);
  await expect(page.locator('#cacheStatus')).toContainText('Ready for offline');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await context.setOffline(true);
  await fill(page);
  await page.locator('#btnUseCurrentGPS').click();
  await expect(page.locator('#locationStatus')).toContainText('9.0 m');
  await page.locator('[name=severity][value=Critical]').check();
  await page.locator('[name=specialNeeds][value="Potable Water"]').check();
  const initial = await page.evaluate(() => JSON.parse(sessionStorage.getItem('resqnet:173:report-draft')).savedAt);
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('resqnet:173:report-draft')).savedAt), { timeout: 5000 }).not.toBe(initial);
  await page.reload();
  await expect(page.locator('#cacheStatus')).toContainText('Ready for offline');
  await expect(page.locator('#draftStatus')).toContainText('Draft restored');
  await expect(page.locator('[name=specialNeeds][value="Potable Water"]')).toBeChecked();
  await expect(page.locator('#locationStatus')).toContainText('9.0 m');

  // Abort the real write transaction as its queue entry is inserted.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function(...args) {
      if (this.name === 'syncQueue') { IDBObjectStore.prototype.add = original; this.transaction.abort(); }
      return original.apply(this, args);
    };
  });
  await page.locator('#submitReport').click();
  await expect(page.locator('#formMessage')).toContainText('Save failed');
  expect(await stored(page)).toHaveLength(0);
  await expect(page.locator('#reporterName')).toHaveValue('Field observer');
  await page.locator('#submitReport').click();
  await expect(page.locator('#formMessage')).toContainText('Report saved');
  const [r] = await stored(page);
  expect(r).toMatchObject({ ...fix, peopleAffected: 12, isSynthetic: false, locationStatus: 'captured', severity: 'Critical', syncStatus: 'pending' });
  expect(await stored(page, 'syncQueue')).toHaveLength(1);
  expect(await page.evaluate(() => sessionStorage.getItem('resqnet:173:report-draft'))).toBeNull();
  await view(page, 'intelligence');
  await complete(page, '1');
  await page.locator('#impactChart').focus(); await page.keyboard.press('Home');
  await expect(page.locator('#pointDetail')).toContainText('z = 0.000');
  await view(page, 'dashboard');
  await expect(page.locator('#criticalAlerts')).toContainText('12 affected');
  await page.locator('#criticalAlerts button').click();
  await page.getByRole('button', { name: 'Edit report', exact: true }).click();
  await page.locator('#reportCoords').fill('');
  await page.locator('#submitReport').click();
  await expect(page.locator('#formMessage')).toContainText('Changes saved');
  expect((await stored(page))[0]).toMatchObject({ latitude: null, longitude: null, accuracy: null, locationStatus: 'pending' });
  await page.locator('#reportsTableBody button').click();
  await expect(page.getByRole('button', { name: 'Show on map' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit report', exact: true }).click();
  await page.locator('#reportCoords').fill('0, 0');
  await page.locator('#submitReport').click();
  await expect(page.locator('#formMessage')).toContainText('Changes saved');
  expect((await stored(page))[0]).toMatchObject({ latitude: 0, longitude: 0, locationStatus: 'manual' });
  await page.locator('#reportsTableBody button').click();
  await page.getByRole('button', { name: 'Show on map' }).click();
  await expect(page.locator('#view-map .leaflet-popup')).toContainText('12 people');
  await context.setOffline(false);
  await expect.poll(async () => (await stored(page))[0].syncStatus).toBe('simulated');
  await view(page, 'reports');
  await page.locator('#reportsTableBody button').click();
  page.once('dialog', d => d.dismiss());
  await page.getByRole('button', { name: 'Delete report' }).click();
  expect(await stored(page)).toHaveLength(1);
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Delete report' }).click();
  await expect(page.locator('#reportsTotalCount')).toContainText('No reports');
  await view(page, 'dashboard');
  await expect(page.locator('#statActiveEmergencies')).toHaveText('0');
  expect(errors).toEqual([]);
});

test('captured 7,300-row workload, cancellation, settings, PNG and indexed register', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation(fix);
  await ready(page);
  await fill(page, '4'); await page.locator('#submitReport').click();
  await expect(page.locator('#formMessage')).toContainText('Report saved');
  await expect(page.locator('#cacheStatus')).toContainText('Ready');
  await context.setOffline(true);
  await page.reload();
  await view(page, 'intelligence');
  await page.locator('#generateData').click();
  await expect(page.locator('#testStatus')).toContainText('7,300 generated');
  await complete(page, '7,300');
  await expect(page.locator('#testStatus')).toContainText('database insertion');
  const rows = await stored(page);
  const training = rows.filter(r => r.isSynthetic);
  expect(training).toHaveLength(7300);
  expect(training.every(r => Math.abs(r.latitude - fix.latitude) < 0.03 && Math.abs(r.longitude - fix.longitude) < 0.04 && r.syncStatus === 'excluded')).toBe(true);
  expect((await stored(page, 'syncQueue')).every(x => !String(x.data.id).startsWith('TEST-'))).toBe(true);
  await expect(page.locator('#anomalyValue')).toHaveText('43');
  await page.locator('#mapImpacts').click();
  await expect(page.locator('#trainingMapCount')).toContainText('43 flagged training locations');
  await page.locator('#hideTrainingPins').click(); await expect(page.locator('#trainingMapNote')).toBeHidden();
  await view(page, 'intelligence');
  const originalChart = await page.locator('canvas').evaluate(c => c.toDataURL());
  await view(page, 'settings');
  await page.locator('#prefPalette').selectOption('plum');
  await page.locator('#prefCategory').selectOption('Power Failure');
  await page.locator('#prefHighlight').uncheck();
  await view(page, 'intelligence');
  await expect.poll(() => page.locator('canvas').evaluate(c => c.toDataURL())).not.toBe(originalChart);
  await view(page, 'reports'); await expect(page.locator('#reportCategory')).toHaveValue('Power Failure');
  await page.locator('#filterDataset').selectOption('test');
  await expect(page.locator('#reportsTableBody tr')).toHaveCount(25);
  const first = await page.locator('#reportsTableBody tr').first().innerText();
  await page.locator('#nextReports').click();
  await expect(page.locator('#reportsTotalCount')).toContainText('Page 2');
  expect(await page.locator('#reportsTableBody tr').first().innerText()).not.toBe(first);
  await page.locator('#filterCategory').selectOption('Power Failure');
  await expect(page.locator('#reportsTableBody tr').first()).toContainText('Power Failure');
  await page.locator('#filterFrom').fill('2099-01-01');
  await expect(page.locator('#reportsTotalCount')).toContainText('No reports');
  await view(page, 'settings');
  await page.locator('#prefRange').selectOption('1');
  await view(page, 'intelligence');
  await expect.poll(async () => Number((await page.locator('#countValue').textContent()).replaceAll(',', ''))).toBeGreaterThan(0);
  expect(Number((await page.locator('#countValue').textContent()).replaceAll(',', ''))).toBeLessThan(7300);
  await view(page, 'settings'); await page.locator('#resetSettings').click();
  await expect(page.locator('#prefThreshold')).toHaveValue('2.25');
  await view(page, 'intelligence'); await complete(page, '7,300');
  await page.locator('#compareMain').check(); await complete(page, '7,300');
  await expect(page.locator('#mainTime')).toContainText('ms');
  // Cancel on the first genuine progress message from a real worker.
  await page.evaluate(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', e => {
          if (e.data.type === 'progress' && e.data.percent === 10 && document.querySelector('#repeatBenchmark').checked) {
            window.Worker = NativeWorker;
            document.querySelector('#cancelAnalysis').click();
          }
        });
      }
    };
  });
  await page.locator('#repeatBenchmark').check();
  await expect(page.locator('#analysisStatus')).toContainText('cancelled');
  await page.locator('#runAnalysis').click();
  await expect(page.locator('#analysisStatus')).toContainText('100 identical passes');
  const canvas = page.locator('#impactChart');
  await canvas.focus(); await page.keyboard.press('End');
  await expect(page.locator('#pointDetail')).toContainText('TEST-173-');
  await page.locator('#impactAlerts button').first().click();
  await expect(page.locator('#reportDetailsContent')).toContainText('Training exercise');
  await expect(page.getByRole('button', { name: 'Assign team' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show on map' }).click();
  await expect(page.locator('.leaflet-popup')).toContainText('Training preview');
  await view(page, 'intelligence');
  const download = page.waitForEvent('download'); await page.locator('#exportChart').click();
  const png = await readFile(await (await download).path());
  expect(png.subarray(1, 4).toString()).toBe('PNG'); expect(png.readUInt32BE(16)).toBeGreaterThan(200);
  await view(page, 'dashboard'); await expect(page.locator('#statActiveEmergencies')).toHaveText('1');
  await view(page, 'intelligence'); page.once('dialog', d => d.accept()); await page.locator('#clearTestData').click();
  await expect(page.locator('#testStatus')).toContainText('7,300 generated records removed');
  expect(await stored(page)).toHaveLength(1);
});

test('draft session lifetime, error-specific GPS feedback and disabled generation without a fix', async ({ page, context }) => {
  await ready(page);
  await page.evaluate(() => { localStorage.setItem('resqnet:173:preferences', '{'); });
  await page.reload();
  await page.locator('#reporterName').fill('Tab-only report');
  await page.locator('#reportCoords').fill('not coordinates');
  await expect(page.locator('#locationStatus')).toContainText('two decimal numbers');
  for (const [code, message] of [[1, 'permission was denied'], [2, 'could not determine'], [3, 'timed out']]) {
    await page.evaluate(code => { navigator.geolocation.getCurrentPosition = (_, error) => error({ code }); }, code);
    await page.locator('#btnUseCurrentGPS').click();
    await expect(page.locator('#locationStatus')).toContainText(message);
  }
  await view(page, 'intelligence'); await page.locator('#generateData').click();
  await expect(page.locator('#testStatus')).toContainText('timed out');
  expect(await stored(page)).toEqual([]);
  await view(page, 'reports');
  await page.evaluate(() => Object.defineProperty(navigator, 'geolocation', { configurable: true, value: undefined }));
  await page.locator('#btnUseCurrentGPS').click();
  await expect(page.locator('#locationStatus')).toContainText('no geolocation support');
  await page.evaluate(() => Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false }));
  await page.locator('#btnUseCurrentGPS').click();
  await expect(page.locator('#locationStatus')).toContainText('HTTPS or localhost');
  await page.close();
  const fresh = await context.newPage(); await ready(fresh);
  await expect(fresh.locator('#reporterName')).toBeEmpty();
  await view(fresh, 'settings'); await expect(fresh.locator('#prefThreshold')).toHaveValue('2.25');
});

test('migrates version 1 and the renamed database once, retains other stores and scoped caches', async ({ page, context }) => {
  await page.goto('/manifest.webmanifest');
  await page.evaluate(async () => {
    for (const name of ['resqnet-173-v1', 'other-app-test']) await caches.open(name);
    const create = name => new Promise((resolve, reject) => {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => {
        const db = open.result;
        const reports = db.createObjectStore('reports', { keyPath:'id' });
        for (const key of ['timestamp','severity','category','status','syncStatus']) reports.createIndex(key, key);
        const original = { id: name, timestamp:'2025-01-01T01:00:00Z', peopleAffected:19, severity:'High', category:'Coastal erosion', specialNeeds:['Survey equipment'], coords: [0,0], status:'Pending', syncStatus:'synced' };
        reports.add(original);
        for (const n of ['teams','resources','shelters','syncQueue','auditLogs','settings']) {
          const store = db.createObjectStore(n, { keyPath: n === 'settings' ? 'key' : n === 'syncQueue' ? 'queueId' : 'id', autoIncrement: ['syncQueue','auditLogs'].includes(n) });
          if (n === 'settings') store.add({ key:'example', value:name });
        }
        if (name === 'resqnet_173') db.createObjectStore('existingCustomStore').put('retained',1);
      };
      open.onsuccess = () => { open.result.close(); resolve(); }; open.onerror = () => reject(open.error);
    });
    await create('ResQNetDB'); await create('resqnet_173');
  });
  await ready(page);
  expect((await stored(page)).map(r => [r.id, r.locationStatus, r.syncStatus])).toEqual([['ResQNetDB','manual','simulated'],['resqnet_173','manual','simulated']]);
  expect(await stored(page, 'existingCustomStore')).toEqual(['retained']);
  expect(await stored(page, 'legacyConflicts')).toHaveLength(1);
  await expect(page.locator('#cacheStatus')).toContainText('Ready');
  expect(await page.evaluate(() => caches.keys())).toEqual(expect.arrayContaining(['resqnet-173-v2','other-app-test']));
  expect(await page.evaluate(() => caches.keys())).not.toContain('resqnet-173-v1');
  const databases = await page.evaluate(() => indexedDB.databases());
  expect(databases).toEqual(expect.arrayContaining([{ name:'ResQNetDB', version:1 }, { name:'resqnet_173', version:2 }]));
  await context.setOffline(true); await page.reload(); await complete(page, '2');
  expect(await stored(page)).toHaveLength(2);
  await page.locator('#filterCategory').selectOption('Coastal erosion');
  await page.locator('#reportsTableBody button').first().click();
  await page.getByRole('button', { name: 'Edit report', exact: true }).click();
  await page.reload();
  await expect(page.locator('#reportCategory')).toHaveValue('Coastal erosion');
  await expect(page.getByLabel('Survey equipment')).toBeChecked();
});

test('responsive field screens and keyboard controls meet automated accessibility checks', async ({ page }) => {
  await ready(page, 'home');
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height:800 });
    for (const screen of ['home','reports','intelligence','settings','dashboard','map','teams','resources','shelters']) {
      await view(page, screen);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), screen + ' at ' + width + 'px').toBeLessThanOrEqual(width + 1);
      const results = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
      expect(results.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([]);
    }
  }
});


test('operational alerts follow edits and thresholds while field teams and inventory stay usable', async ({ page }) => {
  await ready(page);
  await page.locator('#simulateOfflineToggle').check();
  for (let i = 0; i < 7; i++) {
    await fill(page, i === 6 ? '100' : '10');
    await page.locator('#reportCoords').fill('10, 20');
    await page.locator('[name=severity][value=' + (i === 0 ? 'Critical' : 'Low') + ']').check();
    await page.locator('#submitReport').click();
    await expect(page.locator('#reporterName')).toBeEmpty();
  }
  await view(page, 'intelligence'); await complete(page, '7');
  await expect(page.locator('#anomalyValue')).toHaveText('1');
  await expect(page.locator('#impactAlerts')).toContainText('z = 2.449');
  const point = await page.evaluate(() => {
    const chart = window.resqApp.intelligence.chart;
    const last = chart.pixels.find((_, i) => chart.points[i].anomaly);
    const box = chart.canvas.getBoundingClientRect();
    return { x: box.left + last.x, y: box.top + last.y };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#pointDetail')).toContainText('Low severity');
  await page.locator('#mapImpacts').click();
  await expect(page.locator('#disasterMapContainer .impact-pin')).toHaveCount(1);
  await view(page, 'settings'); await page.locator('#prefThreshold').fill('3'); await page.locator('#prefThreshold').press('Tab');
  await view(page, 'intelligence'); await complete(page, '7'); await expect(page.locator('#anomalyValue')).toHaveText('0');
  await view(page, 'dashboard'); await expect(page.locator('#criticalAlerts button')).toHaveCount(1);
  await page.locator('#criticalAlerts button').click(); await page.getByRole('button', { name: 'Assign team' }).click();
  await page.locator('#dispatchModal textarea').fill('Meet at the crossing.');
  await page.getByRole('button', { name: 'Confirm assignment' }).click();
  await expect(page.locator('#dispatchModal')).not.toBeVisible();
  expect((await stored(page)).find(r => r.severity === 'Critical')).toMatchObject({ status: 'Responding', assignedTeamId: expect.any(String) });
  await view(page, 'teams');
  await page.locator('#teamsCardsContainer button').first().click();
  await page.locator('#teamModal [name=assignedZone]').fill('West staging area');
  await page.locator('#teamModal [type=submit]').click();
  await expect(page.locator('#teamsCardsContainer')).toContainText('West staging area');
  await view(page, 'resources');
  await page.getByRole('button', { name: 'Log Restock' }).click();
  await expect(page.locator('#resourceModal')).toBeVisible();
  await page.locator('#resourceModal').getByRole('button', { name: 'Close dialog' }).click();
  const firstResource = (await stored(page, 'resources'))[0];
  await page.locator('#resourcesGrid .resq-card').filter({ hasText: firstResource.name }).locator('button').last().click();
  await page.locator('#resourceModal [name=quantity]').fill('73'); await page.locator('#resourceModal [name=reason]').fill('Stock count');
  await page.locator('#resourceModal [type=submit]').click();
  await expect.poll(async () => (await stored(page, 'resources')).find(r => r.id === firstResource.id).quantity).toBe(73);
  await view(page, 'shelters');
  await page.locator('#sheltersGridContainer button').first().click();
  await page.locator('#shelterModal [name=notes]').fill('Capacity verified on site.');
  await page.locator('#shelterModal [type=submit]').click();
  await expect.poll(async () => (await stored(page, 'shelters')).some(r => r.notes === 'Capacity verified on site.')).toBe(true);
  await view(page, 'settings'); await page.locator('#resetSettings').click();
  await view(page, 'intelligence'); await complete(page, '7'); await page.locator('#impactAlerts button').first().click();
  await page.getByRole('button', { name: 'Edit report' }).click(); await page.locator('#peopleAffected').fill('10');
  await page.locator('#submitReport').click(); await expect(page.locator('#formMessage')).toContainText('Changes saved');
  await view(page, 'intelligence'); await complete(page, '7');
  await expect(page.locator('#anomalyValue')).toHaveText('0'); await expect(page.locator('#sdValue')).toHaveText('0.00');
  const assigned = (await stored(page, 'teams')).find(t => t.assignedReportId);
  await view(page, 'dashboard'); await page.locator('#criticalAlerts button').click();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Delete report' }).click();
  await expect.poll(async () => (await stored(page, 'teams')).find(t => t.id === assigned.id).availability).toBe('Available');
});

test('equal timestamps paginate without overlap, conflicting edits and partial inserts roll back', async ({ page }) => {
  await ready(page);
  const evidence = await page.evaluate(async () => {
    const db = window.resqApp.db;
    const now = new Date().toISOString();
    const base = { category:'Flash Flood', status:'Pending', severity:'Low', timestamp:now, peopleAffected:1, isSynthetic:false };
    for (let i = 0; i < 5; i++) await db.mutateReport({ ...base, id:'row-' + i });
    const query = { dataset:'operational', category:'Flash Flood', from:now, to:now };
    const one = await db.page(query, null, 2), two = await db.page(query, one.next, 2), three = await db.page(query, two.next, 2);
    await db.mutateReport({ ...base, id:'row-0', peopleAffected:5 }, 1);
    let conflict;
    try { await db.mutateReport({ ...base, id:'row-0', peopleAffected:70 }, 1); } catch (e) { conflict = e.message; }
    const { generateRecords } = await import('/js/field.js');
    const rows = generateRecords({ locationStatus:'captured', latitude:1,longitude:1,accuracy:4 });
    rows.at(-1).id = rows[0].id;
    let rejected = false;
    try { await db.insertSynthetic(rows); } catch { rejected = true; }
    return { ids:[...one.rows,...two.rows,...three.rows].map(r => r.id), next:three.next, conflict,
      latest:(await db.get('reports','row-0')).peopleAffected, rejected, synthetic:await db.countDataset('test'), queued:(await db.getPendingSync()).length };
  });
  expect(evidence).toMatchObject({ ids:['row-4','row-3','row-2','row-1','row-0'], next:null, conflict:expect.stringContaining('changed'), latest:5, rejected:true, synthetic:0, queued:6 });
});
