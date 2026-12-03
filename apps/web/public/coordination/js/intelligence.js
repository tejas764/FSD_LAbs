import { analyze } from './analysis.js';
import { IncidentChart } from './chart.js';
import { byId, readPreferences, preferences, DEFAULTS, SETTINGS_KEY, CATEGORIES, captureLocation, generateRecords, actionButton, fmtTime } from './field.js';

const ms = n => n.toFixed(1) + ' ms';
const nextFrame = () => document.hidden ? Promise.resolve() : new Promise(resolve => requestAnimationFrame(resolve));

function runWorker(records, threshold, passes, signal, onProgress) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const start = performance.now();
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    function finish() { worker.terminate(); signal.removeEventListener('abort', cancel); }
    function cancel() { finish(); reject(new DOMException('Analysis cancelled.', 'AbortError')); }
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = e => { finish(); reject(new Error(e.message || 'The analysis worker failed.')); };
    worker.onmessageerror = () => { finish(); reject(new Error('The worker response could not be read.')); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') { onProgress(data.percent); return; }
      const elapsed = performance.now() - start;
      finish();
      if (data.type === 'error') reject(new Error(data.message));
      else resolve({ ...data, elapsed });
    };
    try { worker.postMessage({ records, threshold, passes }); }
    catch (error) { finish(); reject(error); }
  });
}

export class FieldIntelligence {
  constructor(app) {
    this.app = app;
    this.db = app.db;
    this.settings = readPreferences();
    this.chart = new IncidentChart(byId('impactChart'), id => app.viewReportDetails(id));
    this.alertPage = 0;
    this.framePeak = 0;
    this.points = [];
  }
  init() {
    const settings = byId('intelligenceSettings');
    byId('prefCategory').append(...CATEGORIES.map(c => new Option(c, c)));
    this.showPreferences();
    settings.onchange = () => {
      if (!settings.reportValidity()) return;
      this.applySettings({ threshold: byId('prefThreshold').valueAsNumber, category: byId('prefCategory').value,
        range: byId('prefRange').value, palette: byId('prefPalette').value, theme: byId('prefTheme').value, highlight: byId('prefHighlight').checked }, true);
    };
    settings.onsubmit = e => e.preventDefault();
    byId('resetSettings').onclick = () => this.applySettings({ ...DEFAULTS }, true);
    window.addEventListener('storage', e => { if (!e.key || e.key === SETTINGS_KEY) this.applySettings(readPreferences(), false); });
    byId('analysisDataset').onchange = () => this.run();
    byId('runAnalysis').onclick = () => this.run();
    byId('compareMain').onchange = () => this.run();
    byId('repeatBenchmark').onchange = () => this.run();
    byId('cancelAnalysis').onclick = () => {
      this.controller?.abort();
      byId('analysisStatus').textContent = 'Analysis cancelled. Select Run analysis to restart.';
      byId('cancelAnalysis').disabled = true;
    };
    byId('exportChart').onclick = () => this.chart.export().catch(error => this.app.showToast('Export failed', error.message, 'danger'));
    byId('mapImpacts').onclick = () => {
      this.app.navigateTo('map');
      this.app.map.showFlagged(this.locatedAlerts, byId('analysisDataset').value !== 'operational');
    };
    byId('prevAlerts').onclick = () => { this.alertPage--; this.renderAlerts(); };
    byId('nextAlerts').onclick = () => { this.alertPage++; this.renderAlerts(); };
    byId('generateData').onclick = () => this.testData(false);
    byId('clearTestData').onclick = () => this.testData(true);
    window.addEventListener('resqnet:data_changed', e => { if (e.detail?.analysis !== false) this.run(); });
    let last = 0;
    const tick = now => {
      if (last && !document.hidden) this.framePeak = Math.max(this.framePeak, now - last);
      last = now;
      if (this.app.currentView === 'intelligence') byId('framePulse').style.transform = 'translateX(' + Math.round((Math.sin(now / 380) + 1) * 20) + 'px)';
      requestAnimationFrame(tick);
    };
    document.addEventListener('visibilitychange', () => { last = 0; });
    requestAnimationFrame(tick);
    this.run();
  }
  applySettings(raw, persist) {
    const before = this.settings;
    this.settings = preferences(raw);
    let message = 'Preferences applied.';
    if (persist) {
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); }
      catch { message = 'Preferences apply to this page. Browser storage could not save them.'; }
    }
    byId('settingsStatus').textContent = message;
    this.showPreferences();
    window.dispatchEvent(new CustomEvent('resqnet:settings', { detail: this.settings }));
    if (before.range !== this.settings.range || before.threshold !== this.settings.threshold) this.run();
    else this.chart.update(this.points, this.settings);
  }
  showPreferences() {
    const s = this.settings;
    byId('prefCategory').value = s.category; byId('prefThreshold').value = s.threshold;
    byId('prefTheme').value = s.theme;
    document.documentElement.dataset.theme = s.theme;
    byId('activeThreshold').textContent = s.threshold;
    byId('chartRange').textContent = s.range === 'all' ? 'All time' : s.range === '1' ? 'Last 24 hours' : 'Last ' + s.range + ' days';
    byId('prefRange').value = s.range; byId('prefPalette').value = s.palette; byId('prefHighlight').checked = s.highlight;
  }
  async run() {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    const dataset = byId('analysisDataset').value;
    const { threshold, range } = this.settings;
    const passes = byId('repeatBenchmark').checked ? 100 : 1;
    const compare = byId('compareMain').checked;
    const now = Date.now();
    const filters = range === 'all' ? {} : { from: new Date(now - Number(range) * 86400000).toISOString(), to: new Date(now).toISOString() };
    this.points = [];
    this.alerts = [];
    this.alertPage = 0;
    this.chart.update([], this.settings);
    this.renderAlerts();
    this.app.map.setImpact([]);
    this.app.map.clearTraining();
    this.locatedAlerts = []; byId('mapImpacts').disabled = true;
    for (const id of ['meanValue','sdValue','countValue','anomalyValue','workerTime','roundTrip','mainTime','workerFrame','mainFrame']) byId(id).textContent = '—';
    byId('analysisProgress').value = 0;
    byId('cancelAnalysis').disabled = false;
    byId('analysisStatus').textContent = 'Reading incidents from this device…';
    try {
      const project = r => ({ id: r.id, timestamp: r.timestamp, category: r.category, severity: r.severity, peopleAffected: r.peopleAffected });
      const incidents = await this.db.series({ dataset, ...filters });
      const rows = incidents.map(project);
      signal.throwIfAborted();
      // The operational map keeps its own population while viewing a training dataset.
      if (dataset !== 'operational') {
        const operational = (await this.db.series({ dataset: 'operational', ...filters })).map(project);
        if (operational.length) {
          const live = await runWorker(operational, threshold, 1, signal, () => {});
          signal.throwIfAborted();
          this.app.map.setImpact(live.result.points.filter(p => p.anomaly));
        }
      }
      await nextFrame();
      signal.throwIfAborted();
      this.framePeak = 0;
      const response = await runWorker(rows, threshold, passes, signal, percent => {
        byId('analysisProgress').value = percent;
        byId('analysisStatus').textContent = 'Worker analysis · ' + percent + '%';
      });
      await nextFrame();
      signal.throwIfAborted();
      byId('workerFrame').textContent = this.framePeak ? ms(this.framePeak) : 'No frame sampled';
      byId('workerTime').textContent = ms(response.computeMs);
      byId('roundTrip').textContent = ms(response.elapsed);
      const { points, summary } = response.result;
      this.points = points;
      this.alerts = points.filter(p => p.anomaly).sort((a, b) => b.z - a.z);
      const flagged = new Set(this.alerts.map(p => p.id));
      this.locatedAlerts = incidents.filter(r => r.coords && flagged.has(r.id));
      byId('mapImpacts').disabled = !this.locatedAlerts.length;
      if (dataset === 'operational') this.app.map.setImpact(this.alerts);
      this.chart.update(points, this.settings);
      this.renderAlerts();
      byId('meanValue').textContent = summary.count ? summary.mean.toFixed(2) : '—';
      byId('sdValue').textContent = summary.count ? summary.deviation.toFixed(2) : '—';
      byId('countValue').textContent = summary.count.toLocaleString();
      byId('anomalyValue').textContent = summary.anomalies.toLocaleString();
      if (compare) {
        byId('analysisStatus').textContent = 'Measuring the same workload on the main thread…';
        await nextFrame(); signal.throwIfAborted(); this.framePeak = 0;
        const t = performance.now();
        analyze(rows, threshold, passes);
        const duration = performance.now() - t;
        await nextFrame(); signal.throwIfAborted();
        byId('mainTime').textContent = ms(duration);
        byId('mainFrame').textContent = this.framePeak ? ms(this.framePeak) : 'No frame sampled';
      }
      byId('analysisStatus').textContent = 'Complete · ' + summary.count.toLocaleString() + ' records · ' + passes + (passes === 1 ? ' pass' : ' identical passes') +
        (summary.skipped ? ' · ' + summary.skipped + ' invalid counts skipped' : '');
    } catch (error) {
      if (!signal.aborted) byId('analysisStatus').textContent = 'Analysis could not finish. ' + error.message + ' Select Run analysis to retry.';
    } finally { if (!signal.aborted) byId('cancelAnalysis').disabled = true; }
  }
  renderAlerts() {
    const list = byId('impactAlerts'), alerts = this.alerts || [], pageSize = 8;
    list.replaceChildren();
    if (!alerts.length) list.textContent = 'No incidents above the active threshold.';
    for (const p of alerts.slice(this.alertPage * pageSize, (this.alertPage + 1) * pageSize)) {
      const row = document.createElement('div'); row.className = 'impact-row';
      const text = document.createElement('div'), title = document.createElement('strong'), detail = document.createElement('small');
      title.textContent = p.category + ' · ' + p.value.toLocaleString() + ' people';
      detail.textContent = fmtTime(p.timestamp) + ' · z = ' + p.z.toFixed(3);
      text.append(title, detail);
      row.append(text, actionButton('Inspect', () => this.app.viewReportDetails(p.id)));
      list.append(row);
    }
    byId('prevAlerts').disabled = this.alertPage === 0;
    byId('nextAlerts').disabled = (this.alertPage + 1) * pageSize >= alerts.length;
    byId('alertPage').textContent = alerts.length ? 'Page ' + (this.alertPage + 1) + ' of ' + Math.ceil(alerts.length / pageSize) : '';
  }
  async testData(clear) {
    const status = byId('testStatus');
    if (clear && !confirm('Remove generated test reports from this device?')) return;
    byId('generateData').disabled = byId('clearTestData').disabled = true;
    try {
      if (clear) {
        const n = await this.db.clearSynthetic();
        status.textContent = n.toLocaleString() + ' generated records removed.';
      } else {
        if (await this.db.countDataset('test')) throw new Error('Clear the previous test dataset before generating another batch.');
        status.textContent = 'Requesting your device location…';
        const fix = await captureLocation();
        const start = performance.now();
        const rows = generateRecords(fix);
        const built = performance.now();
        await this.db.insertSynthetic(rows);
        const end = performance.now();
        status.textContent = rows.length.toLocaleString() + ' generated · generation ' + ms(built - start) +
          ' · database insertion ' + ms(end - built) + ' · total ' + ms(end - start) + ' (after GPS capture).';
        byId('analysisDataset').value = 'test';
      }
      this.app.changed();
    } catch (error) { status.textContent = error.message; }
    finally { byId('generateData').disabled = byId('clearTestData').disabled = false; }
  }
}
