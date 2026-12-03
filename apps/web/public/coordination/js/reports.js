import { byId, CATEGORIES, DRAFT_KEY, newIncidentId, hasCoordinates, readPreferences, parseCoordinates, captureLocation, fmtTime, actionButton, saveDownload } from './field.js';

const FILTER_KEY = 'resqnet:173:report-filters';
const filterIds = { dataset: 'filterDataset', category: 'filterCategory', from: 'filterFrom', to: 'filterTo',
  severity: 'reportsFilterSeverity', status: 'reportsFilterStatus', sync: 'reportsFilterSync', search: 'reportsSearchInput' };
const selectOptions = items => items.map(item => new Option(item, item));

export class ReportsModule {
  constructor(db, syncEngine) {
    this.db = db;
    this.syncEngine = syncEngine;
    this.form = byId('emergencyReportForm');
    this.fields = this.form.elements;
    this.gps = null;
    this.edit = null;
    this.dirty = false;
    this.pageKeys = [null];
    this.requestId = 0;
    this.locationRequest = 0;
  }
  async init() {
    this.fields.category.value = readPreferences().category;
    this.form.addEventListener('submit', event => { event.preventDefault(); void this.submit(); });
    const changed = event => {
      if (event.target === this.fields.coords) { this.gps = null; this.locationRequest++; this.locationFeedback(); }
      event.target.setCustomValidity?.('');
      this.dirty = true;
      this.saveDraft();
    };
    this.form.addEventListener('input', changed);
    this.form.addEventListener('change', changed);
    byId('btnUseCurrentGPS').onclick = () => this.locate();
    byId('btnPickLocationFromMap').onclick = () => window.resqApp.navigateTo('map');
    byId('clearDraft').onclick = () => this.clearDraft();
    byId('reportFields').disabled = false;
    this.restoreDraft();
    setInterval(() => this.saveDraft(), 3000);
    window.addEventListener('pagehide', () => this.saveDraft());
    window.addEventListener('resqnet:settings', event => {
      if (!this.dirty && !this.edit) this.fields.category.value = event.detail.category;
    });

    await this.addFilterCategories();
    try {
      const filter = JSON.parse(sessionStorage.getItem(FILTER_KEY)) || {};
      for (const [key, id] of Object.entries(filterIds)) if (typeof filter[key] === 'string') byId(id).value = filter[key];
    } catch { /* Start with the visible defaults. */ }
    for (const id of Object.values(filterIds)) byId(id).addEventListener(id === 'reportsSearchInput' ? 'input' : 'change', () => {
      try { sessionStorage.setItem(FILTER_KEY, JSON.stringify(Object.fromEntries(Object.entries(filterIds).map(([k, v]) => [k, byId(v).value])))); }
      catch { /* Filtering still works when tab storage is unavailable. */ }
      this.refresh();
    });
    byId('nextReports').onclick = () => { if (this.next) { this.pageKeys.push(this.next); this.loadPage(); } };
    byId('prevReports').onclick = () => { if (this.pageKeys.length > 1) { this.pageKeys.pop(); this.loadPage(); } };
    byId('btnExportReportsJson').onclick = () => this.exportRecords('json');
    byId('btnExportReportsCsv').onclick = () => this.exportRecords('csv');
    window.addEventListener('resqnet:data_changed', async event => {
      if (event.detail?.analysis !== false) await this.addFilterCategories();
      await this.refresh();
    });
    await this.loadPage();
  }
  async addFilterCategories() {
    const stored = await this.db.categories();
    const control = byId('filterCategory');
    const known = new Set(Array.from(control.options, option => option.value));
    const missing = [...new Set([...CATEGORIES, ...stored])].filter(category => !known.has(category));
    control.append(...selectOptions(missing));
  }
  values() {
    const entries = new FormData(this.form);
    return { ...Object.fromEntries(entries), specialNeeds: entries.getAll('specialNeeds') };
  }
  fill(values) {
    // A restored edit can contain categories and needs from an older installation.
    if (values.category && !Array.from(this.fields.category.options).some(o => o.value === values.category)) {
      const option = new Option(values.category, values.category);
      option.dataset.importedChoice = 'true';
      this.fields.category.add(option);
    }
    const needs = Array.isArray(values.specialNeeds) ? values.specialNeeds : [];
    for (const need of needs) {
      if (typeof need !== 'string' || Array.from(this.form.querySelectorAll('[name=specialNeeds]')).some(el => el.value === need)) continue;
      const label = document.createElement('label'), input = document.createElement('input');
      label.dataset.importedChoice = 'true';
      input.type = 'checkbox'; input.name = 'specialNeeds'; input.value = need;
      label.append(input, ' ' + need); byId('rescueNeeds').append(label);
    }
    for (const field of this.fields) {
      if (!field.name || !(field.name in values)) continue;
      if (field.type === 'checkbox') field.checked = needs.includes(field.value);
      else if (field.type === 'radio') field.checked = values[field.name] === field.value;
      else field.value = values[field.name] ?? '';
    }
    this.locationFeedback();
  }
  saveDraft() {
    if (!this.dirty || this.saving) return;
    try {
      const savedAt = new Date().toISOString();
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ values: this.values(), gps: this.gps, edit: this.edit, savedAt }));
      byId('draftStatus').textContent = 'Draft saved in this tab at ' + new Date(savedAt).toLocaleTimeString();
    } catch { byId('draftStatus').textContent = 'Tab storage is unavailable. Keep this form open.'; }
  }
  restoreDraft() {
    try {
      const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY));
      if (!draft?.values) return;
      const fix = draft.gps;
      this.gps = fix?.locationStatus === 'captured' && hasCoordinates([fix.latitude, fix.longitude]) && Number.isFinite(fix.accuracy) && fix.accuracy >= 0 ? fix : null;
      this.edit = draft.edit || null;
      this.fill(draft.values);
      this.dirty = true;
      this.setFormTitle();
      byId('draftStatus').textContent = 'Draft restored from ' + fmtTime(draft.savedAt);
      window.resqApp.showToast('Draft restored', 'Your unfinished report is ready in Incident reports.', 'info');
    } catch { byId('draftStatus').textContent = 'This tab’s draft could not be restored. You can clear it or enter a new report.'; }
  }
  clearDraft() {
    this.dirty = false;
    this.gps = this.edit = null;
    this.locationRequest++;
    this.form.reset();
    this.form.querySelectorAll("[data-imported-choice]").forEach(el => el.remove());
    for (const field of this.fields) field.setCustomValidity?.('');
    this.fields.category.value = readPreferences().category;
    byId('formMessage').textContent = '';
    this.locationFeedback();
    this.setFormTitle();
    try { sessionStorage.removeItem(DRAFT_KEY); byId('draftStatus').textContent = 'No unfinished draft.'; }
    catch { byId('draftStatus').textContent = 'The saved draft could not be removed from tab storage.'; }
  }
  setFormTitle() {
    byId('reportFormTitle').textContent = this.edit ? 'Edit incident ' + this.edit.id : 'Log an incident';
    byId('submitReport').textContent = this.edit ? 'Save changes' : 'Save report';
  }
  locationFeedback() {
    const el = byId('locationStatus');
    try {
      const coords = parseCoordinates(this.fields.coords.value);
      el.textContent = this.gps ? 'GPS captured · ' + this.gps.latitude.toFixed(6) + ', ' + this.gps.longitude.toFixed(6) + ' · accuracy ±' + this.gps.accuracy.toFixed(1) + ' m'
        : coords ? 'Manual coordinates · accuracy unavailable' : 'Location pending. You can add it after saving.';
    } catch (error) { el.textContent = error.message; }
  }
  async locate() {
    const token = ++this.locationRequest;
    const button = byId('btnUseCurrentGPS');
    button.disabled = true;
    byId('locationStatus').textContent = 'Requesting device position…';
    try {
      const fix = await captureLocation();
      if (token !== this.locationRequest) return;
      this.gps = fix;
      this.fields.coords.value = fix.latitude + ', ' + fix.longitude;
      this.fields.coords.setCustomValidity('');
      this.locationFeedback();
      this.dirty = true;
      this.saveDraft();
    } catch (error) {
      if (token === this.locationRequest) { this.locationFeedback(); byId('locationStatus').textContent += ' ' + error.message; }
    } finally { button.disabled = false; }
  }
  async submit() {
    if (this.saving) return;
    const v = this.values();
    const people = Number(v.peopleAffected);
    let coords;
    try { coords = parseCoordinates(v.coords); }
    catch (error) { this.fields.coords.setCustomValidity(error.message); this.form.reportValidity(); return; }
    for (const name of ['reporterName', 'description']) {
      if (!v[name].trim()) this.fields[name].setCustomValidity('Enter ' + (name === 'description' ? 'an incident description.' : 'a reporter name or call-sign.'));
    }
    if (!v.peopleAffected.trim() || !Number.isSafeInteger(people) || people < 0) this.fields.peopleAffected.setCustomValidity('Enter a whole number of zero or more.');
    if (!this.form.reportValidity()) return;
    const now = new Date().toISOString();
    const id = this.edit?.id || newIncidentId();
    const row = { id, timestamp: this.edit?.timestamp || now, category: v.category, severity: v.severity,
      status: v.status, location: v.location.trim(), reporterName: v.reporterName.trim(), contact: v.contact.trim(),
      description: v.description.trim(), specialNeeds: v.specialNeeds, peopleAffected: people, coords,
      latitude: coords?.[0] ?? null, longitude: coords?.[1] ?? null, accuracy: this.gps?.accuracy ?? null,
      locationStatus: this.gps ? 'captured' : coords ? 'manual' : 'pending' };
    const editing = Boolean(this.edit);
    this.locationRequest++;
    this.saving = true;
    const group = byId('reportFields');
    group.disabled = true;
    try {
      await this.db.mutateReport(row, this.edit?.revision ?? null);
      this.clearDraft();
      byId('formMessage').textContent = (editing ? 'Changes saved' : 'Report saved') + ' on this device. ID ' + id;
      window.resqApp.changed();
      window.resqApp.showToast(editing ? 'Changes saved' : 'Report saved', row.category + ' · ' + people + ' people affected.', 'success');
    } catch (error) {
      byId('formMessage').textContent = 'Save failed. Your draft is still here. ' + error.message;
    } finally { group.disabled = false; this.saving = false; }
  }
  async startEdit(report) {
    if (this.dirty && !confirm('Replace the unfinished form with this report?')) return;
    this.clearDraft();
    this.edit = { id: report.id, revision: report.revision, timestamp: report.timestamp };
    this.gps = report.locationStatus === 'captured' ? { latitude: report.latitude, longitude: report.longitude, accuracy: report.accuracy, locationStatus: 'captured' } : null;
    this.fill({ ...report, coords: report.coords?.join(', ') || '' });
    this.dirty = true;
    this.saveDraft();
    this.setFormTitle();
    window.resqApp.closeModal('reportDetailsModal');
    window.resqApp.navigateTo('reports');
    this.fields.reporterName.focus();
  }
  async remove(report) {
    if (!confirm('Delete incident ' + report.id + ' from this device?')) return;
    try {
      await this.db.mutateReport(report, report.revision, true);
      window.resqApp.closeModal('reportDetailsModal');
      if (this.edit?.id === report.id) this.clearDraft();
      window.resqApp.changed();
      window.resqApp.showToast('Report deleted', report.id, 'success');
    } catch (error) { window.resqApp.showToast('Delete failed', error.message, 'danger'); }
  }
  filters() {
    const f = Object.fromEntries(Object.entries(filterIds).map(([k, id]) => [k, byId(id).value]));
    f.dataset ||= 'operational';
    for (const k of ['severity', 'status', 'sync']) if (f[k] === 'all') f[k] = '';
    if (f.from && f.to && f.from > f.to) throw new Error('The start date must be on or before the end date.');
    if (f.from) f.from = new Date(f.from + 'T00:00:00').toISOString();
    if (f.to) f.to = new Date(f.to + 'T23:59:59.999').toISOString();
    else delete f.to;
    f.search = f.search.trim().toLowerCase();
    return f;
  }
  refresh() { this.pageKeys = [null]; return this.loadPage(); }
  async loadPage() {
    const token = ++this.requestId;
    const body = byId('reportsTableBody');
    try {
      const result = await this.db.page(this.filters(), this.pageKeys.at(-1));
      if (token !== this.requestId) return;
      body.replaceChildren();
      for (const r of result.rows) {
        const tr = body.insertRow();
        for (const value of [r.id, r.severity, r.category, r.location || r.locationStatus, r.peopleAffected ?? 'Unknown', r.status, r.syncStatus]) {
          tr.insertCell().textContent = value;
        }
        tr.insertCell().append(actionButton('Inspect', () => window.resqApp.viewReportDetails(r.id)));
      }
      byId('reportsTotalCount').textContent = result.rows.length ? 'Page ' + this.pageKeys.length + ' · ' + result.rows.length + ' reports' : 'No reports match these filters.';
      this.next = result.next;
    } catch (error) {
      if (token !== this.requestId) return;
      this.next = null; body.replaceChildren(); byId('reportsTotalCount').textContent = error.message;
    }
    byId('prevReports').disabled = this.pageKeys.length < 2;
    byId('nextReports').disabled = !this.next;
  }
  async exportRecords(format) {
    try {
      const f = this.filters(), rows = [];
      let key = null;
      do { const page = await this.db.page(f, key, 500); rows.push(...page.rows); key = page.next; } while (key);
      const cols = ['id','timestamp','category','severity','peopleAffected','status','syncStatus','locationStatus','latitude','longitude','accuracy','reporterName','contact','location','description','specialNeeds','isSynthetic'];
      const csvCell = value => {
        let s = String(value ?? '');
        if (typeof value === 'string' && /^[=+@\-\t\r]/.test(s)) s = "'" + s;
        return '"' + s.replaceAll('"', '""') + '"';
      };
      const content = format === 'json' ? JSON.stringify(rows, null, 2) : [cols.join(','), ...rows.map(r => cols.map(k => csvCell(r[k])).join(','))].join('\r\n');
      saveDownload(new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' }), 'resqnet-' + f.dataset + '.' + format);
    } catch (error) { window.resqApp.showToast('Export failed', error.message, 'danger'); }
  }
}
