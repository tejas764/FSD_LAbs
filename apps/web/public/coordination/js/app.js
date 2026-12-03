import { ResQNetDB } from './db.js';
import { SyncEngine } from './sync.js';
import { ReportsModule } from './reports.js';
import { FieldIntelligence } from './intelligence.js';
import { DashboardModule } from './dashboard.js';
import { DisasterMap } from './map.js';
import { TeamsModule } from './teams.js';
import { ResourcesModule } from './resources.js';
import { SheltersModule } from './shelters.js';
import { byId, fmtTime, actionButton, escapeHTML, inlineArg } from './field.js';

class ResQNetApp {
  async init() {
    this.currentView = 'home';
    byId('communityLink').hidden = !location.pathname.startsWith('/coordination/');
    this.setupNavigation();
    this.registerServiceWorker();
    this.db = await ResQNetDB.open();
    this.syncEngine = new SyncEngine(this.db);
    this.dashboardModule = new DashboardModule(this.db, this.syncEngine);
    this.reportsModule = new ReportsModule(this.db, this.syncEngine);
    this.teamsModule = new TeamsModule(this.db, this.syncEngine);
    this.resourcesModule = new ResourcesModule(this.db, this.syncEngine);
    this.sheltersModule = new SheltersModule(this.db, this.syncEngine);
    this.map = new DisasterMap('disasterMapContainer', this.db, this.syncEngine);
    this.intelligence = new FieldIntelligence(this);
    this.setupControls();
    await Promise.all([this.dashboardModule.init(), this.reportsModule.init(), this.teamsModule.init(),
      this.resourcesModule.init(), this.sheltersModule.init(), this.map.init()]);
    this.intelligence.init();
    this.navigateTo(location.hash.slice(1) || 'home', false);
    await this.syncEngine.update();
    document.body.dataset.ready = 'true';
  }
  async registerServiceWorker() {
    const label = byId('cacheStatus');
    try {
      if (!('serviceWorker' in navigator)) throw new Error('Use localhost or HTTPS in a supported browser.');
      const scope = new URL('./', location.href).href;
      const existing = await navigator.serviceWorker.getRegistration(scope);
      const reg = existing?.scope === scope && existing.active ? existing : await navigator.serviceWorker.register('./sw.js');
      const worker = reg.active || reg.installing || reg.waiting;
      if (!worker) throw new Error('Reload to retry the offline download.');
      if (worker.state !== 'activated') await new Promise((resolve, reject) => {
        const check = () => {
          if (worker.state === 'activated' || worker.state === 'redundant') {
            worker.removeEventListener('statechange', check);
            if (worker.state === 'activated') resolve();
            else reject(new Error('Reconnect and reload to finish downloading the field workspace.'));
          }
        };
        worker.addEventListener('statechange', check);
        check();
      });
      label.textContent = 'Ready for offline use';
    } catch (error) { label.textContent = 'Offline caching unavailable. ' + error.message; }
  }
  setupNavigation() {
    const menu = byId('fieldNav');
    document.querySelector('.skip').onclick = event => { event.preventDefault(); byId('mainContent').focus(); };
    byId('mobileMenuBtn').onclick = () => byId('mobileMenuBtn').setAttribute('aria-expanded', String(menu.classList.toggle('open')));
    document.querySelectorAll('[data-nav]').forEach(el => {
      el.onclick = event => { event.preventDefault(); this.navigateTo(el.dataset.nav); };
    });
    window.addEventListener('hashchange', () => this.navigateTo(location.hash.slice(1), false));
  }
  navigateTo(view, updateHash = true) {
    if (!byId('view-' + view)) view = 'home';
    if (this.currentView === 'map' && view !== 'map') { this.map?.clearPreview(); this.map?.clearTraining(); }
    this.currentView = view;
    for (const section of document.querySelectorAll('main > section')) section.classList.toggle('hidden', section.id !== 'view-' + view);
    for (const link of document.querySelectorAll('nav [data-nav]')) {
      if (link.dataset.nav === view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    }
    byId('fieldNav').classList.remove('open');
    byId('mobileMenuBtn').setAttribute('aria-expanded', 'false');
    if (updateHash && location.hash !== '#' + view) history.pushState(null, '', '#' + view);
    if (view === 'map') requestAnimationFrame(() => this.map?.map?.invalidateSize());
    if (view === 'intelligence') this.intelligence?.chart.redraw();
    if (updateHash) byId('mainContent').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  setupControls() {
    byId('simulateOfflineToggle').onchange = e => this.syncEngine.setSimulatedOffline(e.target.checked);
    byId('userRoleSelect').onchange = e => { this.currentUserRole = e.target.value; this.showToast('Workspace role', this.currentUserRole); };
    byId('headerSyncQueueBtn').onclick = () => this.openSyncModal();
    window.addEventListener('resqnet:connectivity', ({ detail }) => {
      byId('headerSyncQueueCount').textContent = detail.pendingCount;
      const badge = byId('connectionStatusBadge');
      badge.textContent = detail.isOnline ? 'Online' : detail.isSimulated ? 'Offline simulation' : 'Offline';
      badge.classList.toggle('off', !detail.isOnline);
      byId('offlineAlertBanner').classList.toggle('hidden', detail.isOnline);
    });
    window.addEventListener('resqnet:toast', ({ detail }) => this.showToast(detail.title, detail.message, detail.type));
    if ('BroadcastChannel' in window) {
      this.channel = new BroadcastChannel('resqnet:173:changes');
      this.channel.onmessage = ({ data }) => this.changed(data.analysis, false);
    }
    document.querySelectorAll('dialog').forEach(dialog => {
      dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
    });
  }
  changed(analysis = true, broadcast = true) {
    window.dispatchEvent(new CustomEvent('resqnet:data_changed', { detail: { analysis } }));
    if (broadcast) this.channel?.postMessage({ analysis });
    this.syncEngine.update().catch(error => this.showToast('Queue unavailable', error.message, 'danger'));
  }
  showToast(title, message, type = 'info') {
    const block = document.createElement('div');
    block.className = 'field-toast ' + type;
    const heading = document.createElement('strong'), body = document.createElement('p');
    heading.textContent = title; body.textContent = message; block.append(heading, body);
    byId('toastContainer').append(block);
    setTimeout(() => block.remove(), 5000);
  }
  closeModal(id) { byId(id)?.close(); }
  async viewReportDetails(id) {
    const report = await this.db.get('reports', id);
    if (!report) { this.showToast('Report unavailable', 'This report may have been removed.'); return; }
    const panel = byId('reportDetailsContent');
    const title = document.createElement('h3'), text = document.createElement('p'), facts = document.createElement('dl');
    title.textContent = report.category; text.textContent = report.description;
    facts.className = 'report-facts';
    const entries = [
      ['Incident ID', report.id], ['Recorded', fmtTime(report.timestamp)], ['People affected', report.peopleAffected ?? 'Unknown'],
      ['Severity', report.severity], ['Report status', report.status], ['Location', report.location || 'Unspecified'],
      ['Coordinates', report.coords?.join(', ') || 'Pending'], ['Location status', report.locationStatus],
      ['GPS accuracy', report.accuracy == null ? 'Unavailable' : '±' + report.accuracy + ' m'],
      ['Reporter', report.reporterName], ['Contact', report.contact || 'Unspecified'],
      ['Rescue requirements', report.specialNeeds.join(', ') || 'None recorded'], [report.status === 'Resolved' ? 'Last assigned team' : 'Assigned team', report.assignedTeamName || 'Unassigned'],
      ['Dataset', report.dataset], ['Synchronization', report.syncStatus === 'simulated' ? 'Replayed locally (simulation)' : report.syncStatus],
    ];
    for (const [k, v] of entries) {
      const term = document.createElement('dt'), value = document.createElement('dd'); term.textContent = k; value.textContent = v;
      facts.append(term, value);
    }
    const actions = document.createElement('div'); actions.className = 'actions';
    actions.append(actionButton('Edit report', () => this.reportsModule.startEdit(report)), actionButton('Delete report', () => this.reportsModule.remove(report)));
    if (report.coords) actions.append(actionButton('Show on map', () => {
      this.closeModal('reportDetailsModal'); this.navigateTo('map'); this.map.inspectLocation(report);
    }));
    if (!report.isSynthetic) actions.append(actionButton('Assign team', () => { this.closeModal('reportDetailsModal'); this.openDispatchModal(report.id); }));
    panel.replaceChildren(title, text, facts, actions);
    if (!byId('reportDetailsModal').open) byId('reportDetailsModal').showModal();
  }
  async openDispatchModal(id) {
    const [report, teams] = await Promise.all([this.db.get('reports', id), this.db.getAll('teams')]);
    if (!report || report.isSynthetic) return;
    const form = document.createElement('form'); form.className = 'space-y-4';
    const heading = document.createElement('h3'); heading.textContent = 'Assign a team · ' + report.category;
    const select = document.createElement('select'); select.required = true;
    for (const team of teams) select.add(new Option(team.name + ' · ' + team.availability + (team.assignedReportId ? ' · assigned to ' + team.assignedReportId : ''), team.id));
    if (report.assignedTeamId) select.value = report.assignedTeamId;
    const orders = document.createElement('textarea'); orders.className = 'form-input'; orders.maxLength = 1000;
    const teamLabel = document.createElement('label'), orderLabel = document.createElement('label');
    teamLabel.className = orderLabel.className = 'small-control'; teamLabel.append('Response team', select); orderLabel.append('Assignment notes', orders);
    const save = document.createElement('button'); save.className = 'field-primary'; save.textContent = 'Confirm assignment';
    form.append(heading, teamLabel, orderLabel, save);
    form.onsubmit = async e => {
      e.preventDefault(); save.disabled = true;
      try {
        await this.db.mutateReport(report, report.revision, false, { teamId: select.value, orders: orders.value.trim() });
        this.closeModal('dispatchModal'); this.changed(); this.showToast('Assignment saved', report.id, 'success');
      } catch (error) { this.showToast('Assignment failed', error.message, 'danger'); }
      finally { save.disabled = false; }
    };
    byId('dispatchModalContent').replaceChildren(form); byId('dispatchModal').showModal();
  }
  async openTeamModal(teamId) {
    const team = await this.db.get('teams', teamId);
    if (!team) return;

    const modal = document.getElementById('teamModal');
    const content = document.getElementById('teamModalContent');
    if (!modal || !content) return;

    content.innerHTML = `
      <form id="editTeamForm" onsubmit="window.resqApp.handleTeamUpdateSubmit(event, ${inlineArg(team.id)})" class="space-y-4">
        <div>
          <span class="text-xs font-mono text-blue-400 font-bold">${escapeHTML(team.id)}</span>
          <h3 class="text-base font-bold text-white">${escapeHTML(team.name)}</h3>
          <p class="text-xs text-slate-400">Leader: ${escapeHTML(team.leader)} • Radio: ${escapeHTML(team.radioFreq)}</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="form-label" for="asset-availability">Availability Status</label>
            <select id="asset-availability" name="availability" class="form-input text-xs" required>
              <option value="Available" ${team.availability === 'Available' ? 'selected' : ''}>🟢 Available (Standby)</option>
              <option value="Deployed" ${team.availability === 'Deployed' ? 'selected' : ''}>🔵 Deployed (Active)</option>
              <option value="On Rest" ${team.availability === 'On Rest' ? 'selected' : ''}>⚪ On Rest (Regrouping)</option>
            </select>
          </div>
          <div>
            <label class="form-label" for="asset-operationStatus">Operation Status</label>
            <input type="text" id="asset-operationStatus" name="operationStatus" class="form-input text-xs" value="${escapeHTML(team.operationStatus)}" required>
          </div>
        </div>

        <div>
          <label class="form-label" for="asset-assignedZone">Assigned Sector / Zone</label>
          <input type="text" id="asset-assignedZone" name="assignedZone" class="form-input text-xs" value="${escapeHTML(team.assignedZone)}" required>
        </div>

        <div>
          <label class="form-label" for="asset-assignmentNote">Current Task / Assignment Notes</label>
          <textarea id="asset-assignmentNote" name="assignmentNote" rows="2" class="form-input text-xs">${escapeHTML(team.currentAssignment || '')}</textarea>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button type="button" onclick="window.resqApp.closeModal('teamModal')" class="btn-secondary text-xs">Cancel</button>
          <button type="submit" class="btn-primary text-xs">Save Team Status</button>
        </div>
      </form>
    `;

    modal.showModal();
  }

  async handleTeamUpdateSubmit(event, teamId) {
    event.preventDefault();
    const form = event.target;
    const availability = form.availability.value;
    const operationStatus = form.operationStatus.value.trim();
    const assignedZone = form.assignedZone.value.trim();
    const assignmentNote = form.assignmentNote.value.trim();

    await this.teamsModule.updateTeam(teamId, availability, operationStatus, assignedZone, assignmentNote);
    this.closeModal('teamModal');
  }

  /**
   * Edit Resource Modal
   */
  async openResourceModal(resourceId) {
    const item = await this.db.get('resources', resourceId);
    if (!item) return;

    const modal = document.getElementById('resourceModal');
    const content = document.getElementById('resourceModalContent');
    if (!modal || !content) return;

    content.innerHTML = `
      <form id="editResourceForm" onsubmit="window.resqApp.handleResourceUpdateSubmit(event, ${inlineArg(item.id)})" class="space-y-4">
        <div>
          <span class="text-xs font-mono text-blue-400 font-bold">${escapeHTML(item.id)}</span>
          <h3 class="text-base font-bold text-white">${escapeHTML(item.name)}</h3>
          <p class="text-xs text-slate-400">${escapeHTML(item.category)} • Depot: ${escapeHTML(item.location)}</p>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="form-label" for="asset-quantity">Current Quantity (${escapeHTML(item.unit)})</label>
            <input type="number" id="asset-quantity" name="quantity" min="0" class="form-input text-sm font-bold text-blue-400" value="${escapeHTML(item.quantity)}" required>
          </div>
          <div>
            <label class="form-label" for="asset-threshold">Min Safety Threshold</label>
            <input type="number" id="asset-threshold" name="threshold" min="0" class="form-input text-sm" value="${escapeHTML(item.threshold)}" required>
          </div>
        </div>

        <div>
          <label class="form-label" for="asset-reason">Reason for Stock Adjustment</label>
          <input type="text" id="asset-reason" name="reason" class="form-input text-xs" placeholder="e.g. Incoming emergency relief convoy or field distribution" required>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button type="button" onclick="window.resqApp.closeModal('resourceModal')" class="btn-secondary text-xs">Cancel</button>
          <button type="submit" class="btn-primary text-xs">Save Inventory</button>
        </div>
      </form>
    `;

    modal.showModal();
  }

  async handleResourceUpdateSubmit(event, resourceId) {
    event.preventDefault();
    const form = event.target;
    const newQty = parseInt(form.quantity.value, 10);
    const newThreshold = parseInt(form.threshold.value, 10);
    const reason = form.reason.value.trim();

    const item = await this.db.updateAsset('resources', resourceId, 'UPDATE_INVENTORY', current => ({
      ...current, quantity: newQty, threshold: newThreshold, lastUpdated: new Date().toISOString(),
      status: newQty <= newThreshold ? 'Critical Shortage' : newQty <= newThreshold * 1.3 ? 'Low Stock' : 'Adequate',
    }), reason);
    this.closeModal('resourceModal');
    this.showToast('Inventory Updated', `${item.name} set to ${newQty} ${escapeHTML(item.unit)}.`, 'success');
    this.changed(false);
  }

  async quickAdjustResource(resourceId, delta, reason) {
    await this.resourcesModule.adjustQuantity(resourceId, delta, reason);
  }

  async openQuickRestockModal() {
    const stock = await this.db.getAll('resources');
    const shortages = stock.filter(item => item.quantity <= item.threshold);
    if (shortages.length === 1) return this.openResourceModal(shortages[0].id);
    const title = document.createElement('h3');
    title.textContent = shortages.length ? 'Choose a supply to restock' : 'Stock levels are above their thresholds';
    const choices = document.createElement('div');
    choices.className = 'actions';
    for (const item of shortages) {
      choices.append(actionButton(item.name, () => {
        this.closeModal('resourceModal');
        this.openResourceModal(item.id);
      }));
    }
    byId('resourceModalContent').replaceChildren(title, choices);
    byId('resourceModal').showModal();
  }

  /**
   * Shelter Capacity Modal
   */
  async openShelterModal(shelterId) {
    const shelter = await this.db.get('shelters', shelterId);
    if (!shelter) return;

    const modal = document.getElementById('shelterModal');
    const content = document.getElementById('shelterModalContent');
    if (!modal || !content) return;

    content.innerHTML = `
      <form id="editShelterForm" onsubmit="window.resqApp.handleShelterUpdateSubmit(event, ${inlineArg(shelter.id)})" class="space-y-4">
        <div>
          <span class="text-xs font-mono text-emerald-400 font-bold">${escapeHTML(shelter.id)}</span>
          <h3 class="text-base font-bold text-white">${escapeHTML(shelter.name)}</h3>
          <p class="text-xs text-slate-400">${escapeHTML(shelter.type)} • Max Capacity: ${escapeHTML(shelter.capacity)}</p>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="form-label" for="asset-occupancy">Current Occupancy</label>
            <input type="number" id="asset-occupancy" name="occupancy" min="0" max="${shelter.capacity * 2}" class="form-input text-sm font-bold" value="${escapeHTML(shelter.occupancy)}" required>
          </div>
          <div>
            <label class="form-label" for="asset-capacity">Total Rated Capacity</label>
            <input type="number" id="asset-capacity" name="capacity" min="1" class="form-input text-sm" value="${escapeHTML(shelter.capacity)}" required>
          </div>
        </div>

        <div>
          <label class="form-label" for="asset-notes">Field Notes / Resource Needs</label>
          <textarea id="asset-notes" name="notes" rows="2" class="form-input text-xs">${escapeHTML(shelter.notes || '')}</textarea>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button type="button" onclick="window.resqApp.closeModal('shelterModal')" class="btn-secondary text-xs">Cancel</button>
          <button type="submit" class="btn-primary text-xs">Update Facility</button>
        </div>
      </form>
    `;

    modal.showModal();
  }

  async handleShelterUpdateSubmit(event, shelterId) {
    event.preventDefault();
    const form = event.target;
    const occupancy = parseInt(form.occupancy.value, 10);
    const capacity = parseInt(form.capacity.value, 10);
    const notes = form.notes.value.trim();

    const shelter = await this.db.updateAsset('shelters', shelterId, 'UPDATE_SHELTER', current => ({
      ...current, occupancy, capacity, notes, status: occupancy >= capacity ? 'Full - Divert Evacuees' : occupancy >= capacity * 0.8 ? 'Near Capacity' : 'Operating',
    }), notes);
    this.closeModal('shelterModal');
    this.showToast('Facility Updated', `${shelter.name} occupancy updated to ${occupancy}/${capacity}.`, 'success');
    this.changed(false);
  }


  async openSyncModal() {
    const items = await this.db.getPendingSync();
    const box = byId('syncQueueModalContent'), title = document.createElement('h3'), desc = document.createElement('p');
    title.textContent = 'Offline synchronization queue';
    desc.textContent = 'Replay runs on this device. It simulates synchronization and sends no data to a server or emergency service.';
    const list = document.createElement('ul'); list.className = 'queue-list';
    for (const item of items) { const li = document.createElement('li'); li.textContent = item.action + ' · ' + fmtTime(item.createdAt); list.append(li); }
    if (!items.length) list.textContent = 'No queued changes.';
    const replay = actionButton('Run simulated sync', async () => { this.closeModal('syncQueueModal'); await this.syncEngine.syncPendingData(); });
    replay.disabled = !items.length || !this.syncEngine.isOnline;
    const clear = actionButton('Clear queued changes', async () => {
      if (!confirm('Clear these queued changes? The records will stay on this device.')) return;
      await this.db.discardQueued(items.map(item => item.queueId));
      this.closeModal('syncQueueModal');
      this.changed(false);
    });
    clear.disabled = !items.length;
    const actions = document.createElement('div'); actions.className = 'actions'; actions.append(replay, clear);
    box.replaceChildren(title, desc, list, actions); byId('syncQueueModal').showModal();
  }
  locateOnMap(lat, lon) { this.navigateTo('map'); this.map.panTo(lat, lon); }
  fillReportLocation(lat, lon) {
    this.navigateTo('reports');
    const input = byId('reportCoords');
    input.value = lat + ', ' + lon;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

window.resqApp = new ResQNetApp();
window.addEventListener('unhandledrejection', event => {
  window.resqApp.showToast('Operation could not finish', event.reason?.message || 'Please retry.', 'danger');
});
window.resqApp.init().catch(error => {
  const box = byId('startupError');
  box.textContent = 'The coordination workspace could not open. ' + error.message;
  box.classList.remove('hidden');
});

