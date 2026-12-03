export const CATEGORIES = ['Flash Flood', 'Trapped Persons', 'Structural Collapse', 'Medical Emergency', 'Power Failure', 'Cyclone Damage', 'Fire / Hazmat'];
export const DEFAULTS = Object.freeze({ threshold: 2.25, palette: 'coast', range: 'all', theme: 'field', category: 'Flash Flood', highlight: true });
export const SETTINGS_KEY = 'resqnet:173:preferences';
export const DRAFT_KEY = 'resqnet:173:report-draft';
export const BATCH_SIZE = 7300;
export const byId = id => document.getElementById(id);
export const fmtTime = iso => new Date(iso).toLocaleString();
export function preferences(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    threshold: Number.isFinite(s.threshold) && s.threshold >= 0 ? s.threshold : DEFAULTS.threshold,
    palette: ['coast', 'plum', 'amber'].includes(s.palette) ? s.palette : DEFAULTS.palette,
    range: ['all', '1', '7', '30'].includes(s.range) ? s.range : DEFAULTS.range,
    theme: s.theme === 'contrast' ? 'contrast' : 'field',
    category: CATEGORIES.includes(s.category) ? s.category : DEFAULTS.category,
    highlight: typeof s.highlight === 'boolean' ? s.highlight : DEFAULTS.highlight,
  };
}
export function readPreferences() {
  try { return preferences(JSON.parse(localStorage.getItem(SETTINGS_KEY))); }
  catch { return { ...DEFAULTS }; }
}
export function newIncidentId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // getRandomValues is also available on HTTP origins without randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return 'RQ-' + Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}
export function hasCoordinates(coords) {
  return Array.isArray(coords) && coords.length === 2 && coords.every(Number.isFinite) && Math.abs(coords[0]) <= 90 && Math.abs(coords[1]) <= 180;
}
export function parseCoordinates(text) {
  if (!text.trim()) return null;
  const parts = text.split(',').map(s => s.trim());
  if (parts.length !== 2 || !parts.every(s => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s))) {
    throw new Error('Enter latitude and longitude as two decimal numbers separated by a comma, or leave both blank.');
  }
  const coords = parts.map(Number);
  if (Math.abs(coords[0]) > 90 || Math.abs(coords[1]) > 180) {
    throw new Error('Latitude must be between −90 and 90 and longitude between −180 and 180.');
  }
  return coords;
}
export async function captureLocation() {
  if (!window.isSecureContext) throw new Error('GPS needs HTTPS or localhost. Enter coordinates or save with location pending.');
  if (!navigator.geolocation) throw new Error('This browser has no geolocation support. Enter coordinates or save with location pending.');
  const pos = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, error => {
    const messages = { 1: 'Location permission was denied.', 2: 'The device could not determine its position.', 3: 'Location capture timed out.' };
    reject(new Error((messages[error.code] || 'Location capture failed.') + ' Retry, enter coordinates, or save with location pending.'));
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }));
  const { latitude, longitude, accuracy } = pos.coords;
  if (![latitude, longitude, accuracy].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0) {
    throw new Error('The device returned an unusable position. Try capturing again.');
  }
  return { latitude, longitude, accuracy, locationStatus: 'captured' };
}

export function generateRecords(fix, now = Date.now()) {
  if (fix?.locationStatus !== 'captured' || ![fix.latitude, fix.longitude, fix.accuracy].every(Number.isFinite)
      || Math.abs(fix.latitude) > 90 || Math.abs(fix.longitude) > 180 || fix.accuracy < 0) {
    throw new Error('Capture a device position before generating test records.');
  }
  let seed = 173;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const descriptions = ['Water has reached the ground floor.', 'Access to a group of residents is blocked.', 'A building needs a structural inspection.',
    'A field clinic requested transport.', 'Several streets have lost power.', 'Wind damage has closed a road.', 'Smoke was reported near a storage area.'];
  const toRad = Math.PI / 180;
  const origin = fix.latitude * toRad;
  return Array.from({ length: BATCH_SIZE }, (_, i) => {
    // Destination on a sphere within 3 km, including near a pole or the date line.
    const distance = Math.sqrt(random()) * 3 / 6371, bearing = random() * 2 * Math.PI;
    const lat = Math.asin(Math.min(1, Math.max(-1, Math.sin(origin) * Math.cos(distance) +
      Math.cos(origin) * Math.sin(distance) * Math.cos(bearing))));
    const lon = fix.longitude * toRad + Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(origin),
      Math.cos(distance) - Math.sin(origin) * Math.sin(lat));
    const latitude = +(lat / toRad).toFixed(6), longitude = +(((lon / toRad + 540) % 360) - 180).toFixed(6);
    const k = Math.floor(random() * CATEGORIES.length);
    const timestamp = new Date(now - Math.floor(random() * 30 * 86400000)).toISOString();
    const outlier = i % 173 === 0;
    return {
      id: 'TEST-173-' + String(i + 1).padStart(4, '0'), timestamp, updatedAt: timestamp, revision: 1,
      latitude, longitude, coords: [latitude, longitude], accuracy: null, locationStatus: 'manual',
      peopleAffected: outlier ? 380 + Math.floor(random() * 300) : Math.floor(1 + (random() + random()) * 21),
      category: CATEGORIES[k], description: 'Training observation. ' + descriptions[k],
      severity: ['Low', 'Medium', 'High', 'Critical'][Math.floor(random() * 4)], specialNeeds: [],
      reporterName: 'Training exercise', contact: '', location: 'Test area ' + (1 + i % 48),
      isSynthetic: true, dataset: 'test', status: 'Pending', syncStatus: 'excluded',
    };
  });
}
export function actionButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn-secondary';
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}
export function saveDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Legacy card templates also render operator-entered notes and imported records.
export function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
export function inlineArg(value) {
  return escapeHTML(JSON.stringify(String(value)));
}
