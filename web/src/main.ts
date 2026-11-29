import L from 'leaflet';
import { createIcons, ArrowUpRight, Radio, Send, LocateFixed, MapPin, Users, Route, CloudSun, CalendarDays, Check, Sparkles, BellPlus, ArrowRight, LockKeyhole, Grid2x2, MousePointer2, Focus, ScanLine, ChevronDown, X, BellOff, Trash2, RefreshCw, Github } from 'lucide';
import { decodeGeohash, encodeGeohash } from 'geontfy';
import type { Position } from 'geontfy';
import { allTopics, emptyState, escapeHtml, geo, isActive, makeSubscription, upsertSubscription } from './model';
import type { StoredState, Subscription } from './model';
import { readState, recentEvents } from './storage';
import { resumeForegroundMessages, synchronizeSubscriptions, sendPublishBatch, authorizePublish } from './firebase';
import type { AppConfig } from './firebase';
import { preparePublication, sendPublication } from './publishing';
import type { PendingPublication } from './publishing';
import './style.css';
import { mountCaptcha, waitForCaptcha, resetCaptcha } from './captcha';

const icons = { ArrowUpRight, Radio, Send, LocateFixed, MapPin, Users, Route, CloudSun, CalendarDays, Check, Sparkles, BellPlus, ArrowRight, LockKeyhole, Grid2x2, MousePointer2, Focus, ScanLine, ChevronDown, X, BellOff, Trash2, RefreshCw, Github };
const refreshIcons = () => createIcons({ icons });
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let mode: 'subscriber' | 'publisher' = 'subscriber';
let position: Position = { lat: 12.9716, lon: 77.5946 };
let state: StoredState = emptyState();
let config: AppConfig;
let busy = false;
let captchaWait: AbortController | undefined;
let gridVisible = true;
let positionRevision = 0;
let locationRequest = 0;
let pendingPublication: PendingPublication | undefined;
try {
  pendingPublication = JSON.parse(sessionStorage.getItem('geontfy:pending-publication:p9') ?? 'null') ?? undefined;
} catch { pendingPublication = undefined; }
const map = L.map('map', { zoomControl: false, worldCopyJump: true, minZoom: 2 }).setView([position.lat, position.lon], 14);
L.control.zoom({ position: 'topright' }).addTo(map);
const gridLayer = L.layerGroup().addTo(map);
const coverageLayer = L.layerGroup().addTo(map);
const marker = L.marker([position.lat, position.lon], {
  draggable: true,
  icon: L.divIcon({ className: 'pin-marker', html: '<div class="pin-body"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/></svg></div>', iconSize: [36, 42], iconAnchor: [18, 37] }),
}).addTo(map);
const topic = () => element<HTMLInputElement>('topic-input').value.trim();
const radius = () => Number(element<HTMLInputElement>('radius').value);
const validTopic = () => /^[A-Za-z0-9_-]{1,80}$/.test(topic());
function status(message: string, error = false) {
  const box = element('action-status');
  box.hidden = false;
  box.classList.toggle('error', error);
  box.textContent = message;
}
function setBusy(value: boolean) {
  busy = value;
  document.querySelectorAll<HTMLInputElement | HTMLButtonElement>('.sidebar input, .sidebar textarea, .topic-chip, #locate-button').forEach(input => input.disabled = value);
  element<HTMLButtonElement>('action-button').disabled = value;
  element<HTMLButtonElement>('retry-button').disabled = value;
  document.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(button => button.disabled = value);
  const button = element('action-button');
  button.querySelector('span')!.textContent = value ? (mode === 'publisher' ? 'Publishing…' : 'Updating subscriptions…') : mode === 'subscriber' ? 'Subscribe to this area' : 'Publish to this area';
}
function setPosition(next: Position, label = 'Pinned location', recenter = false) {
  if (busy) return;
  positionRevision++;
  element('location-hint').textContent = 'Click anywhere on the map to move your pin.';
  position = { lat: next.lat, lon: ((next.lon + 180) % 360 + 360) % 360 - 180 };
  encodeGeohash(position);
  marker.setLatLng([position.lat, position.lon]);
  if (recenter) map.setView([position.lat, position.lon], 14);
  element('location-name').textContent = label;
  element('coordinates').textContent = `${position.lat.toFixed(5)}, ${position.lon.toFixed(5)}`;
  element<HTMLInputElement>('latitude').value = position.lat.toFixed(6);
  element<HTMLInputElement>('longitude').value = position.lon.toFixed(6);
  renderMap();
}
function rectangle(hash: string, options: L.PathOptions, label = false) {
  const cell = decodeGeohash(hash);
  const shape = L.rectangle([[cell.south, cell.west], [cell.north, cell.east]], { ...options, interactive: false });
  if (label) shape.bindTooltip(hash, { permanent: true, direction: 'center', className: 'geohash-label' });
  return shape;
}
function renderMap() {
  gridLayer.clearLayers();
  coverageLayer.clearLayers();
  const hash = encodeGeohash(position, 9);
  const bounds = decodeGeohash(encodeGeohash(position, 6));
  const width = bounds.east - bounds.west, height = bounds.north - bounds.south;
  if (gridVisible) {
    const seen = new Set<string>();
    for (let x = -4; x <= 4; x++) for (let y = -4; y <= 4; y++) {
      const lat = (bounds.north + bounds.south) / 2 + y * height;
      const lon = ((bounds.west + bounds.east) / 2 + x * width + 540) % 360 - 180;
      if (Math.abs(lat) >= 90) continue;
      const nearby = encodeGeohash({ lat, lon }, 6);
      if (seen.has(nearby)) continue;
      seen.add(nearby);
      rectangle(nearby, { color: '#84966b', weight: .8, opacity: .45, fillColor: '#bdcd9d', fillOpacity: .07 }, map.getZoom() >= 14).addTo(gridLayer);
    }
  }
  element('current-hash').textContent = hash;
  element('selected-topic').textContent = `#${topic() || 'choose-topic'}`;
  let cells: readonly string[] = [];
  let topics: readonly string[] = [];
  try {
    if (mode === 'subscriber') {
      if (element<HTMLInputElement>('area-toggle').checked) rectangle(hash, { color: '#6e8b4f', weight: 2, fillColor: '#a5ba76', fillOpacity: .25 }).addTo(coverageLayer);
      const plan = geo.subscribe(topic(), position);
      cells = plan.cells;
      topics = plan.topics;
      element('cell-count').textContent = String(element<HTMLInputElement>('general-checkbox').checked && topic() !== 'general' ? topics.length * 2 : topics.length);
      element('cell-count-label').textContent = 'subscription topics';
      element('grid-note').textContent = `Your geohash cell · precision 9`;
    } else {
      const plan = geo.publish({ id: 'preview', topicId: topic(), position, radiusMeters: radius(), data: null });
      cells = plan.cells;
      topics = plan.topics;
      if (element<HTMLInputElement>('cells-toggle').checked) cells.forEach(cell => rectangle(cell, { color: '#b28559', weight: 1, fillColor: '#d5ba85', fillOpacity: .22 }).addTo(coverageLayer));
      if (element<HTMLInputElement>('area-toggle').checked) L.circle([position.lat, position.lon], { radius: radius(), color: '#9a6d41', weight: 2, dashArray: '6 5', fillOpacity: .03, interactive: false }).addTo(coverageLayer);
      element('cell-count').textContent = String(cells.length);
      element('cell-count-label').textContent = 'cells in your reach';
      element('grid-note').textContent = `Dashed circle: ${(radius() / 1000).toFixed(1)} km radius · ${(plan.coverage.spillRatio * 100).toFixed(1)}% extra area`;
    }
    element('hash-list').innerHTML = cells.map((cell, index) => `<div class="hash-row"><span>${cell || 'world'}</span><code>${escapeHtml(topics[index])}</code></div>`).join('');
  } catch (error) {
    element('cell-count').textContent = '—';
    element('grid-note').textContent = error instanceof Error ? error.message : 'Cannot calculate cover.';
    element('hash-list').textContent = element('grid-note').textContent;
  }
}
function renderSubscriptions() {
  const container = element('subscription-list');
  element('subscription-count').textContent = String(state.subscriptions.length);
  element('retry-button').hidden = !state.subscriptions.length && !state.activeTopics.length;
  if (!state.subscriptions.length) {
    container.innerHTML = '<div class="empty-state"><i data-lucide="bell-off"></i><strong>No subscriptions</strong><p>Select a topic and subscribe.</p></div>';
  } else {
    container.innerHTML = state.subscriptions.map(sub => {
      const active = isActive(sub, state.activeTopics);
      return `<div class="subscription-item"><div><strong>#${escapeHtml(sub.topicId)}</strong><small>${encodeGeohash(sub.position, 6)} · ${sub.position.lat.toFixed(3)}, ${sub.position.lon.toFixed(3)}</small></div><span class="active-badge ${active ? '' : 'pending'}">${active ? 'SUBSCRIBED' : 'RETRY NEEDED'}</span><button data-remove="${escapeHtml(sub.id)}" aria-label="Unsubscribe from ${escapeHtml(sub.topicId)}"><i data-lucide="trash-2"></i></button></div>`;
    }).join('');
    container.querySelectorAll<HTMLButtonElement>('[data-remove]').forEach(button => button.addEventListener('click', () => {
      if (busy) return;
      void sync(state.subscriptions.filter(sub => sub.id !== button.dataset.remove), 'Subscription removed.');
    }));
  }
  refreshIcons();
}
async function renderInbox() {
  const events = await recentEvents();
  document.querySelector<HTMLElement>('.inbox-section')!.hidden = !events.length;
  element('inbox').innerHTML = events.map(({ event, receivedAt }) => {
    const data = event.data && typeof event.data === 'object' && !Array.isArray(event.data) ? event.data : {};
    const title = typeof data.title === 'string' ? data.title : 'Nearby update';
    const body = typeof data.body === 'string' ? data.body : '';
    return `<article class="inbox-item"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(body)}</p><small>#${escapeHtml(event.topicId)} · ${new Date(receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></article>`;
  }).join('');
}
async function sync(subscriptions: Subscription[], successMessage: string) {
  if (busy) return;
  setBusy(true);
  try {
    if (!('Notification' in window)) throw new Error('Web notifications are not supported here. On iOS, open this site from your Home Screen.');
    if (Notification.permission === 'default') await Notification.requestPermission();
    if (Notification.permission !== 'granted') throw new Error('Notifications are blocked or not allowed. Enable them in your browser’s site settings, then retry.');
    if (!config) throw new Error('App configuration is still loading. Please try again.');
    state = await synchronizeSubscriptions(subscriptions, config);
    status(successMessage);
  } catch (error) {
    status(error instanceof Error ? error.message : 'Unable to update subscriptions.', true);
    state = await readState().catch(() => state);
  } finally {
    renderSubscriptions();
    setBusy(false);
  }
}
async function publish() {
  if (busy) return;
  try {
    pendingPublication = preparePublication({
      topicId: topic(), position, radiusMeters: radius(), data: {
        title: element<HTMLInputElement>('message-title').value,
        body: element<HTMLTextAreaElement>('message-body').value,
      },
    }, pendingPublication);
    const pending = pendingPublication;
    if (!config) throw new Error('App configuration is still loading. Please try again.');
    setBusy(true);
    captchaWait = new AbortController();
    element('cancel-publish').hidden = false;
    element('action-button').querySelector('span')!.textContent = 'Waiting for verification…';
    status('Complete the checkbox or challenge. Your prepared update will publish automatically.');
    const captchaToken = await waitForCaptcha(config.recaptchaSiteKey, captchaWait.signal);
    element('cancel-publish').hidden = true;
    status('Verifying your update…');
    const publishGrant = await authorizePublish(pending.input, captchaToken, config);
    resetCaptcha();
    await sendPublication(pending, body => sendPublishBatch(body, config, publishGrant), current => {
      sessionStorage.setItem('geontfy:pending-publication:p9', JSON.stringify(current));
      status(`FCM accepted ${current.totalTopics - current.pendingTopics.length}/${current.totalTopics} topic sends…`);
    });
    sessionStorage.removeItem('geontfy:pending-publication:p9');
    pendingPublication = undefined;
    status(`Published #${pending.input.topicId}. FCM accepted all ${pending.totalTopics} topic sends. Device delivery may take time.`);
  } catch (error) {
    status(error instanceof Error ? error.message : 'Publishing failed. Retry the same message.', true);
  } finally { captchaWait = undefined; element('cancel-publish').hidden = true; resetCaptcha(); setBusy(false); }
}
function setMode(next: typeof mode) {
  if (busy) return;
  mode = next;
  document.body.classList.toggle('publisher-theme', mode === 'publisher');
  for (const name of ['subscriber', 'publisher'] as const) {
    element(`${name}-tab`).classList.toggle('selected', name === mode);
    element(`${name}-tab`).setAttribute('aria-selected', String(name === mode));
  }
  element('publisher-settings').hidden = mode !== 'publisher';
  element('captcha-panel').hidden = mode !== 'publisher';
  if (mode === 'publisher' && config) void mountCaptcha(config.recaptchaSiteKey).catch(error => status(error.message, true));
  element('general-option').hidden = mode === 'publisher';
  element('action-note').innerHTML = mode === 'publisher'
    ? '<i data-lucide="send"></i> Sends a real update to this topic within the radius.'
    : '<i data-lucide="lock-keyhole"></i> Your browser will ask to allow notifications.';
  element('map-mode-label').textContent = mode === 'publisher' ? 'Publisher · live delivery' : 'Subscriber · precision 9';
  element('action-status').hidden = true;
  setBusy(false);
  renderMap();
  refreshIcons();
}
element('subscriber-tab').addEventListener('click', () => setMode('subscriber'));
element('cancel-publish').addEventListener('click', () => captchaWait?.abort());
element('publisher-tab').addEventListener('click', () => setMode('publisher'));
element('topic-input').addEventListener('input', () => {
  document.querySelectorAll<HTMLElement>('[data-topic]').forEach(button => button.classList.toggle('selected', button.dataset.topic === topic()));
  renderMap();
});
document.querySelectorAll<HTMLElement>('[data-topic]').forEach(button => button.addEventListener('click', () => {
  element<HTMLInputElement>('topic-input').value = button.dataset.topic!;
  element('topic-input').dispatchEvent(new Event('input'));
}));
element('general-checkbox').addEventListener('change', renderMap);
element('radius').addEventListener('input', () => {
  element('radius-label').innerHTML = `${(radius() / 1000).toFixed(1)} <small>km</small>`;
  renderMap();
});
element('action-button').addEventListener('click', () => {
  if (busy) return;
  if (!validTopic()) { status('Use 1–80 letters, numbers, underscores or hyphens for your topic.', true); return; }
  if (mode === 'publisher') {
    void publish();
    return;
  }
  try {
    let desired = upsertSubscription(state.subscriptions, makeSubscription(topic(), position));
    if (element<HTMLInputElement>('general-checkbox').checked) desired = upsertSubscription(desired, makeSubscription('general', position));
    void sync(desired, `Subscribed. ${allTopics(desired).length} FCM topics are active for your saved locations.`);
  } catch (error) { status((error as Error).message, true); }
});
element('retry-button').addEventListener('click', () => void sync(state.subscriptions, 'Subscriptions are up to date.'));
map.on('click', event => setPosition({ lat: event.latlng.lat, lon: event.latlng.lng }));
map.on('zoomend', renderMap);
marker.on('dragend', () => setPosition({ lat: marker.getLatLng().lat, lon: marker.getLatLng().lng }));
element('recenter-button').addEventListener('click', () => map.setView([position.lat, position.lon], 14));
function applyMapPreferences() {
  gridVisible = element<HTMLInputElement>('grid-toggle').checked;
  document.querySelector<HTMLElement>('.coverage-card')!.hidden = !element<HTMLInputElement>('details-toggle').checked;
  document.querySelector<HTMLElement>('.map-note')!.hidden = !element<HTMLInputElement>('area-toggle').checked;
  renderMap();
}
const layerInputs = ['area-toggle', 'cells-toggle', 'grid-toggle', 'details-toggle'];
try {
  const saved = JSON.parse(localStorage.getItem('geontfy:map-view:v2') ?? '{}');
  for (const id of layerInputs) {
    const input = element<HTMLInputElement>(id);
    if (typeof saved[id] === 'boolean') input.checked = saved[id];
  }
} catch {}
for (const id of layerInputs) element(id).addEventListener('change', () => {
  applyMapPreferences();
  try {
    localStorage.setItem('geontfy:map-view:v2', JSON.stringify(Object.fromEntries(layerInputs.map(id => [id, element<HTMLInputElement>(id).checked]))));
  } catch {}
});
applyMapPreferences();
document.addEventListener('click', event => {
  if (!element('layer-menu').contains(event.target as Node)) element<HTMLDetailsElement>('layer-menu').open = false;
});
element('layer-menu').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    element<HTMLDetailsElement>('layer-menu').open = false;
    element('layer-menu').querySelector('summary')!.focus();
  }
});
element('coordinates-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const next = { lat: Number(element<HTMLInputElement>('latitude').value), lon: Number(element<HTMLInputElement>('longitude').value) };
    encodeGeohash(next);
    setPosition(next, 'Pinned coordinates', true);
  } catch { status('Enter a latitude between −90 and 90 and a longitude between −180 and 180.', true); }
});
function requestLocation(automatic = false) {
  const hint = element('location-hint');
  if (!navigator.geolocation) {
    hint.textContent = 'Location unavailable. Choose a point on the map.';
    return;
  }
  const button = element<HTMLButtonElement>('locate-button');
  const revision = positionRevision;
  const request = ++locationRequest;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  hint.textContent = 'Finding your location…';
  function finish() {
    if (request !== locationRequest) return false;
    button.disabled = false;
    button.removeAttribute('aria-busy');
    return !automatic || revision === positionRevision;
  }
  navigator.geolocation.getCurrentPosition(result => {
    if (!finish()) return;
    setPosition({ lat: result.coords.latitude, lon: result.coords.longitude }, 'Your current location', true);
  }, error => {
    if (!finish()) return;
    hint.textContent = error.code === 1
      ? 'Location not allowed. Keeping this pin; choose any point on the map.'
      : 'Could not find your location. Keeping this pin; use GPS to retry.';
  }, { timeout: 12_000, maximumAge: 60_000 });
}
element('locate-button').addEventListener('click', () => requestLocation());
element('how-button').addEventListener('click', () => element<HTMLDialogElement>('how-dialog').showModal());
element('close-dialog').addEventListener('click', () => element<HTMLDialogElement>('how-dialog').close());
window.addEventListener('geontfy:message', () => void renderInbox());
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', event => {
  if (event.data?.type === 'geontfy:message') void renderInbox();
});
refreshIcons();
renderSubscriptions();
renderMap();
if (pendingPublication?.pendingTopics?.length) {
  try {
    const draft = pendingPublication.input;
    element<HTMLInputElement>('topic-input').value = draft.topicId;
    element<HTMLInputElement>('message-title').value = draft.data.title;
    element<HTMLTextAreaElement>('message-body').value = draft.data.body;
    element<HTMLInputElement>('radius').value = String(draft.radiusMeters);
    element('radius').dispatchEvent(new Event('input'));
    setPosition(draft.position, 'Pending publication location', true);
    setMode('publisher');
    status('An unfinished publication is ready. Publish again to retry remaining topics.');
  } catch { pendingPublication = undefined; requestLocation(true); }
} else requestLocation(true);
try {
  const response = await fetch('/app-config.json');
  if (!response.ok) throw new Error('Unable to load app configuration. Reload to try again.');
  config = await response.json();
  if (!element('publisher-settings').hidden) void mountCaptcha(config.recaptchaSiteKey).catch(error => status(error.message, true));
  L.tileLayer(config.tileUrl, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap contributors</a>', keepBuffer: 1 }).addTo(map);
  state = await readState();
  renderSubscriptions();
  if (state.activeTopics.some(topic => topic.includes('.p6.'))) status('Coverage was upgraded. Use Retry sync to refresh your saved subscriptions.');
  await renderInbox();
  await resumeForegroundMessages();
} catch (error) { status((error as Error).message, true); }
