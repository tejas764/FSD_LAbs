import { hasCoordinates, inlineArg, escapeHTML, actionButton } from './field.js';
/**
 * ResQNet - Disaster Monitoring Map Module
 * Leaflet.js Interactive Tactical GIS with Offline Fallback Mode
 */

export class DisasterMap {
  constructor(containerId, db, syncEngine) {
    this.containerId = containerId;
    this.db = db;
    this.syncEngine = syncEngine;
    this.map = null;
    this.tileLayer = null;
    this.layerGroups = {
      emergencies: null,
      shelters: null,
      hospitals: null,
      teams: null,
      grid: null
    };
    this.filters = {
      emergencies: true,
      shelters: true,
      hospitals: true,
      teams: true
    };
    this.isTileOffline = false;
    this.tileErrorCount = 0;
    this.markerVersion = 0;
    this.impacts = new Set();
    this.emergencies = [];
  }

  async init() {
    const container = document.getElementById(this.containerId);
    if (!container) return;

    // Configure Leaflet default image path for offline assets
    if (window.L && window.L.Icon && window.L.Icon.Default) {
      delete window.L.Icon.Default.prototype._getIconUrl;
      window.L.Icon.Default.mergeOptions({
        iconRetinaUrl: './images/leaflet/marker-icon-2x.png',
        iconUrl: './images/leaflet/marker-icon.png',
        shadowUrl: './images/leaflet/marker-shadow.png',
      });
    }

    const defaultCenter = window.SEED_DATA?.metadata?.defaultCenter || [16.5062, 80.6480];
    const defaultZoom = window.SEED_DATA?.metadata?.defaultZoom || 13;

    // Initialize Map
    this.map = L.map(this.containerId, {
      center: defaultCenter,
      zoom: defaultZoom,
      zoomControl: true,
      attributionControl: true
    });

    // Add Tile Layer (OpenStreetMap CartoDB Dark Matter / Standard with fallback)
    this.setupTileLayer();

    // Initialize Layer Groups
    this.layerGroups.emergencies = L.layerGroup().addTo(this.map);
    this.layerGroups.shelters = L.layerGroup().addTo(this.map);
    this.layerGroups.hospitals = L.layerGroup().addTo(this.map);
    this.layerGroups.teams = L.layerGroup().addTo(this.map);
    this.layerGroups.grid = L.layerGroup().addTo(this.map);

    // Setup Tactical Vector Grid (District boundaries and tactical zones for offline clarity)
    this.renderTacticalZones();

    // Map Click Listener to pick coordinates for emergency reporting
    this.map.on('click', (e) => {
      this.handleMapClick(e.latlng);
    });

    // Load and render markers
    await this.refreshMarkers();

    // Setup UI Controls & Listeners
    this.setupControls();
    document.getElementById('hideTrainingPins').onclick = () => this.clearTraining();

    // Listen for data updates
    window.addEventListener('resqnet:data_changed', () => this.refreshMarkers());
    window.addEventListener('resqnet:connectivity', () => this.checkTileStatus());

    // Fix map sizing after render
    setTimeout(() => {
      this.map.invalidateSize();
    }, 250);
  }

  setupTileLayer() {
    // OpenStreetMap standard tile server
    this.tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> | ResQNet Offline Tactical GIS'
    });

    this.tileLayer.on('tileerror', () => {
      this.tileErrorCount++;
      if (this.tileErrorCount >= 3 && !this.isTileOffline) {
        this.setOfflineTileState(true);
      }
    });

    this.tileLayer.on('load', () => {
      if (this.tileErrorCount === 0 && this.syncEngine?.isOnline && !this.isTileOffline) {
        this.setOfflineTileState(false);
      }
    });

    if (this.syncEngine.isOnline) this.tileLayer.addTo(this.map);

    // If initially offline
    if (this.syncEngine && !this.syncEngine.isOnline) {
      this.setOfflineTileState(true);
    }
  }

  setOfflineTileState(isOffline) {
    this.isTileOffline = isOffline;
    if (isOffline && this.map.hasLayer(this.tileLayer)) this.map.removeLayer(this.tileLayer);
    if (!isOffline && !this.map.hasLayer(this.tileLayer)) this.tileLayer.addTo(this.map);
    const banner = document.getElementById('mapOfflineBanner');
    const badge = document.getElementById('mapTileStatusBadge');
    
    if (banner) {
      if (isOffline) {
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }

    if (badge) {
      if (isOffline) {
        badge.innerHTML = `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-950/80 text-amber-300 border border-amber-500/40">
          <span class="w-2 h-2 rounded-full bg-amber-400"></span> Offline Vector Grid Mode
        </span>`;
      } else {
        badge.innerHTML = `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-950/80 text-emerald-300 border border-emerald-500/40">
          <span class="w-2 h-2 rounded-full bg-emerald-400"></span> Street map enabled
        </span>`;
      }
    }
  }

  checkTileStatus() {
    if (!this.syncEngine.isOnline || document.getElementById('mapSimulateOfflineToggle')?.checked) {
      this.setOfflineTileState(true);
    } else {
      if (this.tileErrorCount < 3) this.setOfflineTileState(false);
    }
  }

  /**
   * Tactical Emergency Overlay Zones (Visible both online and offline)
   */
  renderTacticalZones() {
    this.layerGroups.grid.clearLayers();

    // High Flood Risk Zone (Red / Amber Polygon)
    const floodZoneCoords = [
      [16.5200, 80.6300],
      [16.5300, 80.6450],
      [16.5180, 80.6550],
      [16.5080, 80.6460],
      [16.5100, 80.6350]
    ];

    const floodPolygon = L.polygon(floodZoneCoords, {
      color: '#EF4444',
      weight: 2,
      dashArray: '6, 6',
      fillColor: '#DC2626',
      fillOpacity: 0.12
    }).bindTooltip('Scenario overlay · Sector 4 flood zone', {
      sticky: true,
      className: 'bg-slate-900 text-red-300 text-xs border border-red-500/30'
    });

    this.layerGroups.grid.addLayer(floodPolygon);

    // Evacuation Corridor Line (Green)
    const evacCorridor = [
      [16.5062, 80.6480],
      [16.5150, 80.6520],
      [16.5320, 80.6620]
    ];
    const evacLine = L.polyline(evacCorridor, {
      color: '#10B981',
      weight: 3,
      dashArray: '8, 8'
    }).bindTooltip('Scenario overlay · North Haven evacuation corridor', {
      sticky: true,
      className: 'bg-slate-900 text-emerald-300 text-xs border border-emerald-500/30'
    });

    this.layerGroups.grid.addLayer(evacLine);

    // River channel representation
    const riverCoords = [
      [16.4850, 80.6280],
      [16.5050, 80.6380],
      [16.5160, 80.6450],
      [16.5350, 80.6700]
    ];
    const riverLine = L.polyline(riverCoords, {
      color: '#38BDF8',
      weight: 4,
      opacity: 0.4
    }).bindTooltip('Scenario overlay · Tributary canal', { sticky: true });

    this.layerGroups.grid.addLayer(riverLine);
  }

  /**
   * Refresh all layer groups from IndexedDB
   */
  async refreshMarkers() {
    if (!this.map) return;

    const version = ++this.markerVersion;
    const [reports, shelters, teams] = await Promise.all([this.db.series({ dataset: 'operational' }), this.db.getAll('shelters'), this.db.getAll('teams')]);
    if (version !== this.markerVersion) return;
    this.emergencies = reports;
    this.renderEmergencies();
    this.layerGroups.shelters.clearLayers();
    this.layerGroups.hospitals.clearLayers();
    this.layerGroups.teams.clearLayers();
    shelters.forEach(item => {
      if (hasCoordinates(item.coords)) {
        if (item.type === 'Hospital') {
          const marker = this.createHospitalMarker(item);
          this.layerGroups.hospitals.addLayer(marker);
        } else {
          const marker = this.createShelterMarker(item);
          this.layerGroups.shelters.addLayer(marker);
        }
      }
    });

    // 3. Load Rescue Teams
    teams.forEach(team => {
      if (hasCoordinates(team.coords)) {
        const marker = this.createTeamMarker(team);
        this.layerGroups.teams.addLayer(marker);
      }
    });
  }

  /**
   * Create custom SVG icon for emergency report
   */
  renderEmergencies() {
    const layer = this.layerGroups.emergencies;
    if (!layer) return;
    layer.clearLayers();
    for (const r of this.emergencies) {
      if (!r.coords) continue;
      layer.addLayer(this.createEmergencyMarker(r));
    }
  }
  setImpact(points) {
    this.impacts = new Set(points.map(p => p.id));
    this.renderEmergencies();
  }
  clearTraining() {
    this.training?.remove();
    this.training = null;
    document.getElementById('trainingMapNote').hidden = true;
  }
  showFlagged(reports, training) {
    this.clearPreview();
    this.clearTraining();
    if (!reports.length) return;
    if (training) {
      this.training = L.layerGroup().addTo(this.map);
      for (const report of reports) {
        const label = document.createElement('div');
        label.append('Training · ' + report.category + ' · ' + report.peopleAffected + ' people ',
          actionButton('Inspect', () => window.resqApp.viewReportDetails(report.id)));
        L.circleMarker(report.coords, { color: '#c5a5ff', radius: 8, dashArray: '3 2', weight: 3 })
          .bindPopup(label).addTo(this.training);
      }
      document.getElementById('trainingMapNote').hidden = false;
      document.getElementById('trainingMapCount').textContent = reports.length + ' flagged training locations. Operational markers retain their severity colors.';
    } else {
      document.getElementById('filterEmergencies').checked = true;
      this.filters.emergencies = true;
      this.layerGroups.emergencies.addTo(this.map);
    }
    this.map.invalidateSize();
    this.map.fitBounds(L.latLngBounds(reports.map(r => r.coords)), { padding: [40, 40], maxZoom: 15, animate: false });
  }
  inspectLocation(report) {
    if (!report.coords) return;
    this.clearPreview();
    this.clearTraining();
    this.panTo(report.latitude, report.longitude);
    const label = document.createElement('span');
    label.textContent = (report.isSynthetic ? 'Training preview · ' : '') + report.category + ' · ' + report.peopleAffected + ' people';
    this.preview = L.circleMarker(report.coords, { radius: 20, color: '#ffb276', fillOpacity: 0.12, weight: 3, dashArray: '4 3' })
      .addTo(this.map).bindPopup(label).openPopup();
  }
  clearPreview() {
    if (this.preview) { this.preview.remove(); this.preview = null; }
  }
  createEmergencyMarker(report) {
    const flagged = this.impacts.has(report.id);
    const colors = { Critical: '#e65969', High: '#f18c48', Medium: '#d9ab58', Low: '#55b8a2' };
    const dot = document.createElement('div');
    dot.className = 'incident-map-dot' + (flagged ? ' impact-pin' : '');
    dot.style.background = colors[report.severity] || '#8397a4';
    dot.textContent = report.severity === 'Critical' ? '!' : '•';
    const title = report.severity + ' · ' + report.category + (flagged ? ' · High impact' : '');
    const marker = L.marker(report.coords, { title, alt: title, icon: L.divIcon({ html: dot, className: '', iconSize: [26, 26], iconAnchor: [13, 13] }) });
    const body = document.createElement('div');
    const heading = document.createElement('strong'), desc = document.createElement('p');
    heading.textContent = title; desc.textContent = report.location + ' · ' + report.peopleAffected + ' people';
    body.append(heading, desc, actionButton('Inspect report', () => window.resqApp.viewReportDetails(report.id)));
    return marker.bindPopup(body);
  }

  createShelterMarker(shelter) {
    const isFull = shelter.occupancy >= shelter.capacity;
    const color = isFull ? '#DC2626' : '#10B981';

    const html = `
      <div class="relative flex items-center justify-center" style="width: 32px; height: 32px;">
        <div class="w-8 h-8 rounded-lg flex items-center justify-center text-sm shadow-md border border-white/60" style="background-color: ${color};">
          ⛺
        </div>
      </div>
    `;

    const icon = L.divIcon({
      className: 'custom-div-icon',
      html: html,
      iconSize: [32, 32],
      iconAnchor: [16, 32],
      popupAnchor: [0, -28]
    });

    const marker = L.marker(shelter.coords, { icon });
    const occupancyPercent = Math.round((shelter.occupancy / shelter.capacity) * 100);

    const popupContent = `
      <div class="min-w-[220px] text-slate-100">
        <div class="flex items-center justify-between border-b border-slate-700 pb-1.5 mb-2">
          <span class="text-xs font-bold text-emerald-400">Emergency Shelter</span>
          <span class="text-xs px-2 py-0.5 rounded-full ${isFull ? 'bg-red-500/20 text-red-300' : 'bg-emerald-500/20 text-emerald-300'}">${escapeHTML(shelter.status)}</span>
        </div>
        <h4 class="font-bold text-sm text-white mb-1">${escapeHTML(shelter.name)}</h4>
        <p class="text-xs text-slate-400 mb-2">${escapeHTML(shelter.location)}</p>

        <div class="space-y-1.5 text-xs bg-slate-950/60 p-2 rounded border border-slate-800 mb-2">
          <div class="flex justify-between">
            <span class="text-slate-400">Occupancy:</span>
            <span class="font-bold text-white">${escapeHTML(shelter.occupancy)} / ${escapeHTML(shelter.capacity)} (${occupancyPercent}%)</span>
          </div>
          <div class="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
            <div class="${occupancyPercent >= 90 ? 'bg-red-500' : 'bg-emerald-500'} h-1.5 rounded-full" style="width: ${Math.min(occupancyPercent, 100)}%"></div>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-400">Water Supply:</span>
            <span class="text-slate-200">${escapeHTML(shelter.waterSupply)}</span>
          </div>
        </div>

        <button onclick="window.resqApp.openShelterModal(${inlineArg(shelter.id)})" class="w-full px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-xs font-medium border border-slate-700 transition-colors">
          Manage Shelter Capacity
        </button>
      </div>
    `;

    marker.bindPopup(popupContent);
    return marker;
  }

  /**
   * Create custom icon for hospital
   */
  createHospitalMarker(hospital) {
    const html = `
      <div class="relative flex items-center justify-center" style="width: 34px; height: 34px;">
        <div class="w-8 h-8 rounded-full bg-cyan-600 border-2 border-white shadow-lg flex items-center justify-center text-sm font-bold text-white">
          🏥
        </div>
      </div>
    `;

    const icon = L.divIcon({
      className: 'custom-div-icon',
      html: html,
      iconSize: [34, 34],
      iconAnchor: [17, 34],
      popupAnchor: [0, -30]
    });

    const marker = L.marker(hospital.coords, { icon });

    const popupContent = `
      <div class="min-w-[220px] text-slate-100">
        <div class="flex items-center justify-between border-b border-slate-700 pb-1.5 mb-2">
          <span class="text-xs font-bold text-cyan-400">Medical Facility</span>
          <span class="text-xs px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300">${escapeHTML(hospital.status)}</span>
        </div>
        <h4 class="font-bold text-sm text-white mb-1">${escapeHTML(hospital.name)}</h4>
        <p class="text-xs text-slate-400 mb-2">${escapeHTML(hospital.location)}</p>

        <div class="space-y-1.5 text-xs bg-slate-950/60 p-2 rounded border border-slate-800 mb-2">
          <div class="flex justify-between">
            <span class="text-slate-400">Bed Occupancy:</span>
            <span class="font-bold text-white">${escapeHTML(hospital.occupancy)} / ${escapeHTML(hospital.capacity)}</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-400">ICU Beds Available:</span>
            <span class="font-bold ${hospital.icuBedsAvailable <= 4 ? 'text-red-400' : 'text-emerald-400'}">${escapeHTML(hospital.icuBedsAvailable)} beds</span>
          </div>
          <div class="flex justify-between">
            <span class="text-slate-400">Oxygen Status:</span>
            <span class="text-slate-200">${escapeHTML(hospital.oxygenSupply)}</span>
          </div>
        </div>

        <button onclick="window.resqApp.navigateTo('shelters')" class="w-full px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-xs font-medium border border-slate-700 transition-colors">
          View Hospital Status
        </button>
      </div>
    `;

    marker.bindPopup(popupContent);
    return marker;
  }

  /**
   * Create custom icon for rescue team
   */
  createTeamMarker(team) {
    const isDeployed = team.availability === 'Deployed';
    const color = isDeployed ? '#3B82F6' : '#10B981';

    const html = `
      <div class="relative flex items-center justify-center" style="width: 32px; height: 32px;">
        <div class="w-8 h-8 rounded-lg flex items-center justify-center text-sm shadow-md border-2 border-white/80" style="background-color: ${color};">
          🛡️
        </div>
      </div>
    `;

    const icon = L.divIcon({
      className: 'custom-div-icon',
      html: html,
      iconSize: [32, 32],
      iconAnchor: [16, 32],
      popupAnchor: [0, -28]
    });

    const marker = L.marker(team.coords, { icon });

    const popupContent = `
      <div class="min-w-[230px] text-slate-100">
        <div class="flex items-center justify-between border-b border-slate-700 pb-1.5 mb-2">
          <span class="text-xs font-bold text-blue-400">Rescue Team</span>
          <span class="text-xs px-2 py-0.5 rounded-full ${isDeployed ? 'bg-blue-500/20 text-blue-300' : 'bg-emerald-500/20 text-emerald-300'}">${escapeHTML(team.availability)}</span>
        </div>
        <h4 class="font-bold text-sm text-white mb-0.5">${escapeHTML(team.name)}</h4>
        <p class="text-xs text-slate-400 mb-2">Leader: ${escapeHTML(team.leader)} (${escapeHTML(team.members)} members)</p>

        <div class="space-y-1 text-xs bg-slate-950/60 p-2 rounded border border-slate-800 mb-2">
          <div><span class="text-slate-400">Operation:</span> <span class="text-white font-medium">${escapeHTML(team.operationStatus)}</span></div>
          <div><span class="text-slate-400">Radio:</span> <span class="text-cyan-400 font-mono">${escapeHTML(team.radioFreq)}</span></div>
          ${team.currentAssignment ? `<div class="text-slate-300 text-[11px] pt-1 border-t border-slate-800">${escapeHTML(team.currentAssignment)}</div>` : ''}
        </div>

        <button onclick="window.resqApp.openTeamModal(${inlineArg(team.id)})" class="w-full px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-semibold transition-colors">
          Manage Team Status
        </button>
      </div>
    `;

    marker.bindPopup(popupContent);
    return marker;
  }

  /**
   * Handle user clicking on the map: pick coordinates for reporting
   */
  handleMapClick(latlng) {
    const lat = latlng.lat.toFixed(5);
    const lng = latlng.lng.toFixed(5);

    L.popup()
      .setLatLng(latlng)
      .setContent(`
        <div class="text-slate-100 text-xs p-1">
          <p class="font-bold text-sm text-white mb-1">📍 Selected Coordinates</p>
          <p class="font-mono text-cyan-400 mb-2">${lat}, ${lng}</p>
          <p class="text-slate-400 mb-2">Use this location to log an emergency incident or mark relief resources.</p>
          <button onclick="window.resqApp.fillReportLocation(${lat}, ${lng})" class="w-full px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded font-semibold transition-colors">
            🚨 Report Incident Here
          </button>
        </div>
      `)
      .openOn(this.map);
  }

  setupControls() {
    // Checkbox filters
    const filterIds = [
      { id: 'filterEmergencies', key: 'emergencies' },
      { id: 'filterShelters', key: 'shelters' },
      { id: 'filterHospitals', key: 'hospitals' },
      { id: 'filterTeams', key: 'teams' }
    ];

    filterIds.forEach(({ id, key }) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', (e) => {
          this.filters[key] = e.target.checked;
          if (e.target.checked) {
            this.map.addLayer(this.layerGroups[key]);
          } else {
            this.map.removeLayer(this.layerGroups[key]);
          }
        });
      }
    });

    // Reset view button
    const resetBtn = document.getElementById('mapResetViewBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        const defaultCenter = window.SEED_DATA?.metadata?.defaultCenter || [16.5062, 80.6480];
        const defaultZoom = window.SEED_DATA?.metadata?.defaultZoom || 13;
        this.map.setView(defaultCenter, defaultZoom);
      });
    }

    // Toggle Offline simulation for map
    const mapOfflineToggle = document.getElementById('mapSimulateOfflineToggle');
    if (mapOfflineToggle) {
      mapOfflineToggle.addEventListener('change', (e) => {
        this.tileErrorCount = 0;
        this.setOfflineTileState(e.target.checked || !this.syncEngine.isOnline);
      });
    }
  }

  /**
   * Pan to specific coordinate
   */
  panTo(lat, lng, zoom = 15) {
    if (this.map) {
      this.map.setView([lat, lng], zoom, { animate: true });
    }
  }
}
