import {
  apiRequest,
  clearSession,
  getSavedToken,
  getSavedUser,
  saveSession,
  updateSavedUser,
} from './apiClient.js';
import {
  DEMO_PRESETS,
  attachAutocomplete,
  computeAlternativeRoutes,
  geocodeLocation,
  getApproximateNetworkLocation,
  initMapsService,
  renderRouteMap,
  reverseGeocode,
} from './mapsService.js';

const state = {
  config: null,
  user: null,
  contacts: [],
  journeys: [],
  notifications: [],
  activeJourney: null,
  planner: {
    origin: DEMO_PRESETS['mmut-gkp-railway'].origin,
    destination: DEMO_PRESETS['mmut-gkp-railway'].destination,
    route: null,
  },
  gps: {
    lastCoords: null,
    lastAddress: 'MMUT, Gorakhpur',
    watchId: null,
  },
  simStep: 0,
  lastAutoWhatsappAlert: null,
  deviationModal: {
    open: false,
    timerId: null,
    secondsLeft: 30,
  },
  durationTimerId: null,
  pendingOtpIdentifier: '',
  forgotStep: 1,
  deferredInstallPrompt: null,
  wakeLock: null,
  quickRidePlace: null,
  confirmationTimeoutSeconds: 30,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message, type = 'info') {
  const container = $('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function formatDuration(startedAt) {
  if (!startedAt) return '00:00';
  const sec = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function openAuthModal(panel = 'login') {
  $('modal-auth').classList.remove('hidden');
  setAuthPanel(panel);
}

function closeAuthModal() {
  $('modal-auth').classList.add('hidden');
}

function setAuthPanel(panel) {
  const isTab = panel === 'login' || panel === 'signup';
  $('auth-tabs-bar').classList.toggle('hidden', !isTab);
  document.querySelectorAll('.auth-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.authMode === panel);
  });
  ['form-login', 'form-signup', 'form-otp', 'form-forgot'].forEach((id) => {
    $(id)?.classList.add('hidden');
  });
  $(`form-${panel}`)?.classList.remove('hidden');
}

function updateUserHeaderUI(user) {
  state.user = user || null;
  const firstName = (user?.name || 'Priya').split(' ')[0];
  $('dash-greeting').textContent = `Hello, ${firstName}!`;

  if (user) {
    $('btn-open-auth').classList.add('hidden');
    $('user-chip').classList.remove('hidden');
    $('user-avatar').textContent = firstName.charAt(0).toUpperCase();
  } else {
    $('btn-open-auth').classList.remove('hidden');
    $('user-chip').classList.add('hidden');
  }
}

async function hydrateWebsiteFeatures(user = null) {
  updateUserHeaderUI(user);

  await Promise.allSettled([
    loadContacts(),
    loadJourneys(),
    loadNotifications(),
    loadSettings(),
  ]);

  attachAutocomplete($('planner-from'), (p) => {
    state.planner.origin = p;
  });
  attachAutocomplete($('planner-to'), (p) => {
    state.planner.destination = p;
  });
  attachAutocomplete($('quick-ride-dest'), (p) => {
    state.quickRidePlace = p;
    if (p?.label) {
      syncQuickRideToJourney(p.label, p);
    }
  });

  await previewPlannerRoute();
  renderLiveTracking();
  renderDashboard();
  detectBrowserGps(true);
}

async function detectBrowserGps(silent = false) {
  const prevAddr = state.gps.lastAddress || 'MMUT, Gorakhpur';
  if (!silent && $('dash-location-val')) {
    $('dash-location-val').textContent = 'Detecting GPS...';
  }

  const applyDetected = async (lat, lng, accuracy, labelOverride = null, isApprox = false) => {
    const addr = labelOverride || (await reverseGeocode(lat, lng));
    state.gps.lastCoords = { lat, lng, accuracy };
    state.gps.lastAddress = addr;
    if ($('dash-location-val')) $('dash-location-val').textContent = addr;

    const currentFrom = $('planner-from')?.value.trim() || '';
    if (
      $('planner-from') &&
      (!silent || !currentFrom || currentFrom.includes('Madan Mohan Malaviya') || currentFrom.includes('MMUT') || currentFrom.includes('Indiranagar'))
    ) {
      $('planner-from').value = addr;
      state.planner.origin = { lat, lng, label: addr };
      if ($('planner-to')?.value.trim()) {
        await previewPlannerRoute();
      }
    }

    if (!isApprox && state.activeJourney && state.activeJourney.status !== 'completed') {
      pushLocationUpdate(lat, lng, accuracy).catch(() => {});
    }
    return addr;
  };

  const tryNetworkFallback = async (reasonMsg) => {
    const netLoc = await getApproximateNetworkLocation();
    if (netLoc) {
      await applyDetected(netLoc.lat, netLoc.lng, netLoc.accuracy, netLoc.label, true);
      if (!silent) showToast(reasonMsg || `Approximate location: ${netLoc.label}`, 'info');
      return true;
    }
    if ($('dash-location-val')) $('dash-location-val').textContent = prevAddr;
    if (!silent) showToast(reasonMsg || 'Location unavailable — enable Location permission in browser settings.', 'error');
    return false;
  };

  if (!navigator.geolocation) {
    await tryNetworkFallback('Browser GPS unsupported — using network location.');
    return;
  }

  const getPos = (opts) =>
    new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, opts);
    });

  try {
    let pos;
    try {
      pos = await getPos({ enableHighAccuracy: true, maximumAge: 15000, timeout: 7000 });
    } catch (err) {
      if (err?.code === 1) throw err;
      pos = await getPos({ enableHighAccuracy: false, maximumAge: 120000, timeout: 10000 });
    }
    const lat = Number(pos.coords.latitude.toFixed(6));
    const lng = Number(pos.coords.longitude.toFixed(6));
    const accuracy = Math.round(pos.coords.accuracy || 15);
    const addr = await applyDetected(lat, lng, accuracy, null, false);
    if (!silent) showToast(`Current location updated: ${addr}`, 'success');
  } catch (err) {
    if (err?.code === 1) {
      const msg = !window.isSecureContext
        ? 'Exact GPS requires HTTPS or localhost; using approximate network location.'
        : 'Location permission denied — allow Location in browser settings.';
      await tryNetworkFallback(msg);
    } else {
      await tryNetworkFallback('GPS signal unavailable — using approximate network location.');
    }
  }
}

async function loadContacts() {
  try {
    const res = await apiRequest('/api/contacts');
    state.contacts = res.contacts || [];
    renderContacts();
  } catch (err) {
    showToast(err.message || 'Could not load contacts.', 'error');
  }
}

async function loadJourneys() {
  try {
    const res = await apiRequest(`/api/journeys?userId=${encodeURIComponent(state.user?.id || 'usr_priya_demo')}`);
    state.journeys = res.journeys || [];
    state.activeJourney = state.journeys.find((j) => j.status !== 'completed') || null;
    if (state.activeJourney) {
      startDurationTicker();
      startGpsWatch();
      acquireWakeLock();
    }
    renderDashboard();
    renderLiveTracking();
    renderHistory();
  } catch (err) {
    renderDashboard();
    renderLiveTracking();
    renderHistory();
    showToast(err.message || 'Could not fetch journeys.', 'error');
  }
}

async function loadNotifications() {
  try {
    const res = await apiRequest('/api/notifications');
    state.notifications = res.notifications || [];
  } catch {
    state.notifications = [];
  }
}

async function loadSettings() {
  try {
    const res = await apiRequest('/api/settings');
    const s = res.settings || {};
    state.confirmationTimeoutSeconds = Number(s.confirmationTimeoutSeconds) || 30;
    $('set-threshold').value = s.deviationThresholdMeters || 100;
    $('set-threshold-val').textContent = `${s.deviationThresholdMeters || 100}m`;
    if ($('set-timer')) {
      $('set-timer').value = String(state.confirmationTimeoutSeconds);
      $('set-timer-val').textContent = `${state.confirmationTimeoutSeconds}s`;
    }
    $('set-persistent').value = String(s.persistentCount || 3);
    $('set-auto-wa-path').checked = s.autoWhatsappOnPathChange !== false;
    $('set-sms').checked = s.sms !== false;
    $('set-wa').checked = s.whatsapp !== false;
    if ($('dash-radar-val')) {
      $('dash-radar-val').textContent = `${s.deviationThresholdMeters || 100}m · ${state.confirmationTimeoutSeconds}s Timer`;
    }
  } catch {
    // Keep defaults if settings fail to load
  }
}

function renderDashboard() {
  $('dash-location-val').textContent = state.gps.lastAddress || 'MMUT, Gorakhpur';
  const statusEl = $('dash-journey-status');
  const rideStatusPill = $('quick-ride-status-pill');
  const vehicleBtn = $('btn-edit-ride-vehicle');

  if (state.activeJourney && state.activeJourney.status !== 'completed') {
    const labelMap = {
      on_track: 'On Track',
      deviation_detected: 'Deviation >100m',
      awaiting_confirmation: 'Check Safety',
      alert_sent: 'Alert Sent',
    };
    statusEl.textContent = labelMap[state.activeJourney.status] || 'Active';

    if (rideStatusPill) {
      const wakeLabel = state.wakeLock ? 'Wake Lock ON' : 'Route Guard ON';
      rideStatusPill.textContent = state.activeJourney.rideProvider
        ? `${state.activeJourney.rideProvider} · ${wakeLabel}`
        : wakeLabel;
      rideStatusPill.classList.add('armed');
    }
    if (vehicleBtn) {
      if (state.activeJourney.vehicleNumber) {
        vehicleBtn.textContent = `Vehicle: ${state.activeJourney.vehicleNumber} ✎`;
        vehicleBtn.classList.remove('hidden');
      } else if (state.activeJourney.rideProvider && state.activeJourney.rideProvider !== 'Rapido') {
        vehicleBtn.textContent = '+ Enter Vehicle No';
        vehicleBtn.classList.remove('hidden');
      } else {
        vehicleBtn.classList.add('hidden');
      }
    }
  } else {
    statusEl.textContent = 'Not Started';
    if (rideStatusPill) {
      rideStatusPill.textContent = state.wakeLock ? 'Wake Lock Active' : 'Wake Lock Ready';
      rideStatusPill.classList.remove('armed');
    }
    vehicleBtn?.classList.add('hidden');
  }
}

async function previewPlannerRoute() {
  const fromTxt = $('planner-from').value.trim() || 'Madan Mohan Malaviya University of Technology (MMUT), Gorakhpur';
  const toTxt = $('planner-to').value.trim() || 'Gorakhpur Junction Railway Station, Gorakhpur';
  try {
    const orig =
      state.gps.lastCoords && state.gps.lastAddress && fromTxt === state.gps.lastAddress
        ? { lat: state.gps.lastCoords.lat, lng: state.gps.lastCoords.lng, label: state.gps.lastAddress }
        : await geocodeLocation(fromTxt, state.gps.lastCoords);
    const dest = await geocodeLocation(toTxt, orig);
    const routes = await computeAlternativeRoutes(orig, dest);
    const route = routes[0];
    state.planner.origin = orig;
    state.planner.destination = dest;
    state.planner.route = route;

    $('planner-eta-text').textContent = route.etaText || '25 min';
    $('planner-dist-text').textContent = `(${route.distanceText || '8.5 km'})`;

    renderRouteMap($('planner-map-canvas'), {
      origin: orig,
      destination: dest,
      routePath: route.path,
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderLiveTracking() {
  const j = state.activeJourney;
  const waLink = $('live-whatsapp-open-link');
  const smsLink = $('live-sms-open-link');
  const iconEl = $('live-normal-icon');
  const dotEl = $('live-dot-indicator');

  if (!j || j.status === 'completed') {
    dotEl?.classList.remove('live-pulse');
    $('live-status-label').textContent = 'Not Started';
    $('live-eta-chip').textContent = '--';
    $('live-distance').textContent = '--';
    $('live-duration').textContent = '00:00';
    if ($('live-offroute')) {
      $('live-offroute').textContent = `0m / ${$('set-threshold')?.value || 100}m`;
      $('live-offroute').style.color = '#FFFFFF';
    }
    $('live-normal-text').textContent = 'Start a journey in Plan Journey to monitor live GPS and route deviation.';
    if (iconEl) {
      iconEl.textContent = '✓';
      iconEl.style.background = '#FACC15';
    }
    waLink?.classList.add('hidden');
    smsLink?.classList.add('hidden');
    renderRouteMap($('live-map-canvas'), {
      origin: state.planner.origin,
      destination: state.planner.destination,
      routePath: state.planner.route?.path || [],
    });
    return;
  }

  const labelMap = {
    on_track: 'On Track',
    deviation_detected: 'Deviation Detected',
    awaiting_confirmation: 'Confirm Safety',
    alert_sent: 'Emergency Alert Sent',
  };
  $('live-status-label').textContent = labelMap[j.status] || 'On Track';
  dotEl?.classList.add('live-pulse');
  $('live-eta-chip').textContent = j.etaText || '12 min';
  $('live-duration').textContent = formatDuration(j.startedAt);
  $('live-distance').textContent = j.distanceText || '6.2 km';

  const thresholdM = j.alertSettings?.deviationThresholdMeters || 100;
  const offM = j.distanceFromRouteMeters ?? 0;
  if ($('live-offroute')) {
    $('live-offroute').textContent = `${offM}m / ${thresholdM}m`;
    $('live-offroute').style.color = offM > thresholdM ? '#F43F5E' : '#FFFFFF';
  }

  const waDelivery = state.lastAutoWhatsappAlert?.deliveries?.find((d) => d.whatsappUrl);
  const smsDelivery = state.lastAutoWhatsappAlert?.deliveries?.find((d) => d.smsUrl);

  const livePt = j.lastLocation || state.gps.lastCoords || j.origin;
  const liveLat = livePt?.lat ?? 12.9784;
  const liveLng = livePt?.lng ?? 77.6408;
  const liveMsg = `SANKET Live Location (${j.origin?.label || 'Origin'} -> ${j.destination?.label || 'Destination'}): ${liveLat.toFixed(6)}, ${liveLng.toFixed(6)} https://www.google.com/maps?q=${liveLat.toFixed(6)},${liveLng.toFixed(6)}`;
  const primaryContact = state.contacts.find((c) => c.notifyWhatsapp !== false) || state.contacts[0];
  const primaryDigits = String(primaryContact?.phone || '').replace(/[^\d]/g, '');
  const primaryWaDigits = primaryDigits.length === 10 ? `91${primaryDigits}` : primaryDigits;
  const liveWaHref = primaryWaDigits
    ? `https://wa.me/${primaryWaDigits}?text=${encodeURIComponent(liveMsg)}`
    : `https://wa.me/?text=${encodeURIComponent(liveMsg)}`;
  const primarySmsPhone = primaryWaDigits ? `+${primaryWaDigits}` : String(primaryContact?.phone || '').trim();
  const liveSmsHref = `sms:${primarySmsPhone}?body=${encodeURIComponent(liveMsg)}`;

  if (j.status === 'on_track') {
    $('live-normal-text').textContent = `Route is normal (${liveLat.toFixed(4)}, ${liveLng.toFixed(4)} · within ${thresholdM}m)`;
    if (iconEl) {
      iconEl.textContent = '✓';
      iconEl.style.background = '#FACC15';
    }
    if (waLink) {
      waLink.href = liveWaHref;
      waLink.classList.remove('hidden');
    }
    if (smsLink) {
      smsLink.href = liveSmsHref;
      smsLink.classList.remove('hidden');
    }
  } else if (j.status === 'deviation_detected') {
    $('live-normal-text').textContent = `Off route by ${offM}m (>${thresholdM}m limit) — confirming...`;
    if (iconEl) {
      iconEl.textContent = '!';
      iconEl.style.background = '#F2A54A';
    }
    if (waLink) {
      waLink.href = liveWaHref;
      waLink.classList.remove('hidden');
    }
    if (smsLink) {
      smsLink.href = liveSmsHref;
      smsLink.classList.remove('hidden');
    }
  } else {
    const names = [...new Set(
      (state.lastAutoWhatsappAlert?.deliveries || [])
        .map((d) => d.contactName)
        .filter(Boolean)
    )].join(', ');
    $('live-normal-text').textContent = names
      ? `Deviation >${thresholdM}m (${offM}m) · WhatsApp & SIM SMS ready for ${names}`
      : `Deviation detected (${offM}m from route, >${thresholdM}m)`;
    if (iconEl) {
      iconEl.textContent = '!';
      iconEl.style.background = '#F43F5E';
    }
    if (waLink) {
      waLink.href = waDelivery?.whatsappUrl || liveWaHref;
      waLink.classList.remove('hidden');
    }
    if (smsLink) {
      smsLink.href = smsDelivery?.smsUrl || liveSmsHref;
      smsLink.classList.remove('hidden');
    }
  }

  renderRouteMap($('live-map-canvas'), {
    origin: j.origin,
    destination: j.destination,
    routePath: j.routePath,
    currentLocation: j.lastLocation,
    status: j.status,
  });
}

function renderContacts() {
  if ($('tab-badge-contacts')) {
    $('tab-badge-contacts').textContent = String(state.contacts.length);
  }
  const list = $('contacts-list');
  if (!state.contacts.length) {
    list.innerHTML = '<div class="glass-card contact-row-card"><span class="dash-subtitle">No emergency contacts added yet. Click + Add Contact.</span></div>';
    return;
  }
  list.innerHTML = state.contacts
    .map(
      (c) => `
      <div class="glass-card contact-row-card">
        <div class="contact-left">
          <div class="contact-avatar">${escapeHtml((c.name || 'C').charAt(0).toUpperCase())}</div>
          <div>
            <strong>${escapeHtml(c.name)}</strong>
            <span>${escapeHtml(c.phone)} ${c.notifyWhatsapp !== false ? '· Auto WhatsApp' : ''}</span>
          </div>
        </div>
        <div class="contact-right">
          <span class="priority-pill ${c.priority === 'Secondary' ? 'secondary' : ''}">${escapeHtml(c.priority || 'Primary')}</span>
          <button type="button" class="icon-action-btn" data-edit-contact="${escapeHtml(c.id)}" title="Edit Contact" aria-label="Edit Contact">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
          <button type="button" class="icon-action-btn del" data-del-contact="${escapeHtml(c.id)}" title="Delete Contact" aria-label="Delete Contact">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          </button>
        </div>
      </div>`
    )
    .join('');
}

function renderHistory() {
  if ($('tab-badge-history')) {
    $('tab-badge-history').textContent = String(state.journeys.length);
  }
  $('btn-clear-history')?.classList.toggle('hidden', state.journeys.length === 0);
  const list = $('history-list');
  if (!state.journeys.length) {
    list.innerHTML = '<div class="glass-card contact-row-card"><span class="dash-subtitle">No journeys recorded yet.</span></div>';
    return;
  }
  list.innerHTML = state.journeys
    .map(
      (j) => `
      <div class="glass-card contact-row-card">
        <div class="contact-left">
          <div class="contact-avatar">R</div>
          <div>
            <strong>${escapeHtml(j.origin?.label || 'Origin')} → ${escapeHtml(j.destination?.label || 'Destination')}</strong>
            <span>${new Date(j.startedAt).toLocaleString()} · ${escapeHtml(j.distanceText || '--')}</span>
          </div>
        </div>
        <div class="contact-right">
          <span class="priority-pill ${j.status === 'alert_sent' ? 'secondary' : ''}">${escapeHtml(j.status)}</span>
          <button type="button" class="icon-action-btn del" data-del-journey="${escapeHtml(j.id)}" title="Delete Journey" aria-label="Delete Journey">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          </button>
        </div>
      </div>`
    )
    .join('');
}

function startDurationTicker() {
  clearInterval(state.durationTimerId);
  state.durationTimerId = setInterval(() => {
    if (state.activeJourney && state.activeJourney.status !== 'completed') {
      $('live-duration').textContent = formatDuration(state.activeJourney.startedAt);
    }
  }, 1000);
}

function startGpsWatch() {
  stopGpsWatch();
  if (!navigator.geolocation) return;

  const onPosition = async (pos) => {
    const lat = Number(pos.coords.latitude.toFixed(6));
    const lng = Number(pos.coords.longitude.toFixed(6));
    const accuracy = Math.round(pos.coords.accuracy || 15);
    state.gps.lastCoords = { lat, lng, accuracy };
    if (state.activeJourney && state.activeJourney.status !== 'completed') {
      await pushLocationUpdate(lat, lng, accuracy);
    }
  };

  // Start watching with high accuracy, falling back automatically to network location on laptops
  state.gps.watchId = navigator.geolocation.watchPosition(
    onPosition,
    () => {
      stopGpsWatch();
      state.gps.watchId = navigator.geolocation.watchPosition(
        onPosition,
        () => {},
        { enableHighAccuracy: false, maximumAge: 10000, timeout: 10000 }
      );
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 }
  );

  // Trigger an immediate single GPS fix so live marker/status refresh right away
  getCurrentGpsCoordsPromise().then((loc) => {
    if (loc && state.activeJourney && state.activeJourney.status !== 'completed') {
      pushLocationUpdate(loc.lat, loc.lng, loc.accuracy || 20).catch(() => {});
    }
  });
}

function stopGpsWatch() {
  if (state.gps.watchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(state.gps.watchId);
    state.gps.watchId = null;
  }
}

async function ensureJourneySessionOnServer(journey) {
  if (!journey) return null;
  const started = await apiRequest('/api/journeys/start', {
    method: 'POST',
    body: JSON.stringify({
      journeyId: journey.id,
      userId: journey.userId || state.user?.id || 'usr_priya_demo',
      userName: journey.userName || state.user?.name || 'Priya Sharma',
      origin: journey.origin,
      destination: journey.destination,
      routePath: journey.routePath,
      etaText: journey.etaText,
      distanceText: journey.distanceText,
      contacts: state.contacts,
      notifyContactsOnStart: false,
      rideProvider: journey.rideProvider,
      vehicleNumber: journey.vehicleNumber,
      alertSettings: journey.alertSettings,
    }),
  });
  if (started?.journey) {
    state.activeJourney = started.journey;
    state.journeys = [started.journey, ...state.journeys.filter((x) => x.id !== started.journey.id)];
  }
  return state.activeJourney;
}

async function pushLocationUpdate(lat, lng, accuracy = 12) {
  if (!state.activeJourney) return;
  let res;
  try {
    res = await apiRequest(`/api/journeys/${encodeURIComponent(state.activeJourney.id)}/location`, {
      method: 'POST',
      body: JSON.stringify({ lat, lng, accuracy, contacts: state.contacts }),
    });
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('not found')) {
      const recovered = await ensureJourneySessionOnServer(state.activeJourney);
      if (!recovered) throw err;
      res = await apiRequest(`/api/journeys/${encodeURIComponent(recovered.id)}/location`, {
        method: 'POST',
        body: JSON.stringify({ lat, lng, accuracy, contacts: state.contacts }),
      });
    } else {
      throw err;
    }
  }
  if (res.ignoredLowAccuracy) return;

  state.activeJourney.status = res.status;
  state.activeJourney.distanceFromRouteMeters = res.distanceFromRouteMeters;
  state.activeJourney.lastLocation = res.lastLocation;
  state.activeJourney.requiresConfirmation = res.requiresConfirmation;

  if (res.autoWhatsappAlert) {
    state.lastAutoWhatsappAlert = res.autoWhatsappAlert;
    const names = (res.autoWhatsappAlert.deliveries || [])
      .filter((d) => d.channel?.includes('WhatsApp'))
      .map((d) => d.contactName)
      .join(', ');
    const thresholdM = state.activeJourney?.alertSettings?.deviationThresholdMeters || 100;
    const msg =
      res.autoWhatsappAlert.mode === 'live'
        ? `Route deviation (>${thresholdM}m)! Alert sent to ${names || 'added contacts'}.`
        : `Route deviation (${res.distanceFromRouteMeters}m > ${thresholdM}m)! Tap Open WhatsApp / SIM SMS in the popup.`;
    showToast(msg, 'error');
    loadNotifications();
  } else if (res.status === 'deviation_detected') {
    const thresholdM = state.activeJourney?.alertSettings?.deviationThresholdMeters || 100;
    showToast(`Off-route (${res.distanceFromRouteMeters}m > ${thresholdM}m) — reading ${res.consecutiveDeviations}/${res.persistentCountRequired}.`, 'info');
  } else if (res.status === 'on_track') {
    state.lastAutoWhatsappAlert = null;
  }

  renderDashboard();
  renderLiveTracking();

  if (res.requiresConfirmation && !state.deviationModal.open) {
    openDeviationModal(res.distanceFromRouteMeters);
  }
}

function openDeviationModal(dist) {
  const thresholdM = state.activeJourney?.alertSettings?.deviationThresholdMeters || 100;
  const timeoutSec =
    Number(state.activeJourney?.alertSettings?.confirmationTimeoutSeconds) ||
    Number(state.confirmationTimeoutSeconds) ||
    30;
  state.deviationModal.open = true;
  state.deviationModal.secondsLeft = timeoutSec;
  $('dev-modal-desc').textContent = `Your GPS position is ${dist}m away from the planned route (limit ${thresholdM}m). Confirm if this detour is intentional.`;
  $('dev-countdown-sec').textContent = `${timeoutSec}s`;

  const waContainer = $('dev-wa-quick-links');
  if (waContainer) {
    const deliveries = (state.lastAutoWhatsappAlert?.deliveries || []).filter(
      (d) => d.whatsappUrl || d.smsUrl
    );
    waContainer.innerHTML = deliveries.length
      ? deliveries
          .map((d) => {
            const actionBtn = d.whatsappUrl
              ? `<a href="${escapeHtml(d.whatsappUrl)}" target="_blank" rel="noopener noreferrer" class="priority-pill">Open WhatsApp ↗</a>`
              : `<a href="${escapeHtml(d.smsUrl)}" class="priority-pill secondary">Send SIM SMS ↗</a>`;
            return `
            <div class="glass-card contact-row-card" style="padding:9px 12px;">
              <div><strong>${escapeHtml(d.contactName)}</strong><span> · ${escapeHtml(d.channel)}</span></div>
              ${actionBtn}
            </div>`;
          })
          .join('')
      : '';
  }

  $('modal-deviation').classList.remove('hidden');

  clearInterval(state.deviationModal.timerId);
  state.deviationModal.timerId = setInterval(async () => {
    state.deviationModal.secondsLeft -= 1;
    $('dev-countdown-sec').textContent = `${state.deviationModal.secondsLeft}s`;
    if (state.deviationModal.secondsLeft <= 0) {
      clearInterval(state.deviationModal.timerId);
      await handleDeviation('timeout');
    }
  }, 1000);
}

async function handleDeviation(action) {
  clearInterval(state.deviationModal.timerId);
  state.deviationModal.open = false;
  $('modal-deviation').classList.add('hidden');
  if (!state.activeJourney) return;

  try {
    let res;
    try {
      res = await apiRequest(`/api/journeys/${encodeURIComponent(state.activeJourney.id)}/confirm-deviation`, {
        method: 'POST',
        body: JSON.stringify({ action, contacts: state.contacts, userName: state.user?.name || 'Priya Sharma' }),
      });
    } catch (err) {
      if (String(err?.message || '').toLowerCase().includes('not found')) {
        const recovered = await ensureJourneySessionOnServer(state.activeJourney);
        if (!recovered) throw err;
        res = await apiRequest(`/api/journeys/${encodeURIComponent(recovered.id)}/confirm-deviation`, {
          method: 'POST',
          body: JSON.stringify({ action, contacts: state.contacts, userName: state.user?.name || 'Priya Sharma' }),
        });
      } else {
        throw err;
      }
    }
    state.activeJourney = res.journey;
    state.journeys = state.journeys.map((x) => (x.id === res.journey.id ? res.journey : x));
    renderDashboard();
    renderLiveTracking();
    renderHistory();
    if (res.alert) {
      showSosResult(res.alert);
    } else {
      showToast('Route confirmed safe. Journey stays On Track.', 'success');
    }
  } catch (err) {
    showToast(err.message || 'Could not update deviation status.', 'error');
  }
}

async function acquireWakeLock() {
  if (!('wakeLock' in navigator)) return false;
  try {
    if (state.wakeLock) return true;
    state.wakeLock = await navigator.wakeLock.request('screen');
    state.wakeLock.addEventListener('release', () => {
      state.wakeLock = null;
    });
    renderDashboard();
    return true;
  } catch {
    return false;
  }
}

async function releaseWakeLock() {
  if (!state.wakeLock) return;
  try {
    await state.wakeLock.release();
  } catch {
    // Ignore already released
  }
  state.wakeLock = null;
  renderDashboard();
}

function getCurrentGpsCoordsPromise() {
  return new Promise((resolve) => {
    const fallbackCoords = state.gps.lastCoords || {
      lat: state.planner.origin?.lat || 26.7306,
      lng: state.planner.origin?.lng || 83.4333,
      accuracy: 25,
    };

    if (!navigator.geolocation) {
      resolve(fallbackCoords);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracy = Math.round(pos.coords.accuracy || 15);
        const addr = await reverseGeocode(lat, lng).catch(() => `${lat.toFixed(4)}, ${lng.toFixed(4)}`);
        state.gps.lastCoords = { lat, lng, accuracy };
        state.gps.lastAddress = addr;
        $('dash-location-val').textContent = addr;
        resolve({ lat, lng, accuracy, label: addr });
      },
      () => {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            const lat = Number(pos.coords.latitude.toFixed(6));
            const lng = Number(pos.coords.longitude.toFixed(6));
            const accuracy = Math.round(pos.coords.accuracy || 35);
            const addr = await reverseGeocode(lat, lng).catch(() => `${lat.toFixed(4)}, ${lng.toFixed(4)}`);
            state.gps.lastCoords = { lat, lng, accuracy };
            state.gps.lastAddress = addr;
            $('dash-location-val').textContent = addr;
            resolve({ lat, lng, accuracy, label: addr });
          },
          async () => {
            if (!state.gps.lastCoords) {
              const netLoc = await getApproximateNetworkLocation();
              if (netLoc) {
                state.gps.lastCoords = { lat: netLoc.lat, lng: netLoc.lng, accuracy: netLoc.accuracy };
                state.gps.lastAddress = netLoc.label;
                if ($('dash-location-val')) $('dash-location-val').textContent = netLoc.label;
                resolve(netLoc);
                return;
              }
            }
            resolve({ ...fallbackCoords, label: state.gps.lastAddress || 'Current Location' });
          },
          { enableHighAccuracy: false, maximumAge: 60000, timeout: 6000 }
        );
      },
      { enableHighAccuracy: true, timeout: 5000 }
    );
  });
}

function buildRideRedirectUrl(provider, pickup, dest) {
  const dropName = dest.label || 'Drop Location';
  const enc = encodeURIComponent;
  const ua = navigator.userAgent || '';
  const isAndroid = /android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);

  let webUrl = '';
  let nativeUrl = '';

  if (provider === 'ola') {
    webUrl = `https://book.olacabs.com/?lat=${pickup.lat}&lng=${pickup.lng}&drop_name=${enc(dropName)}&drop_lat=${dest.lat}&drop_lng=${dest.lng}`;
    nativeUrl = isAndroid
      ? `intent://app/launch?lat=${pickup.lat}&lng=${pickup.lng}&drop_lat=${dest.lat}&drop_lng=${dest.lng}&drop_name=${enc(dropName)}#Intent;scheme=olacabs;package=com.olacabs.customer;S.browser_fallback_url=${enc(webUrl)};end`
      : `olacabs://app/launch?lat=${pickup.lat}&lng=${pickup.lng}&drop_lat=${dest.lat}&drop_lng=${dest.lng}&drop_name=${enc(dropName)}`;
  } else if (provider === 'uber') {
    webUrl = `https://m.uber.com/ul/?action=setPickup&pickup[latitude]=${pickup.lat}&pickup[longitude]=${pickup.lng}&dropoff[formatted_address]=${enc(dropName)}&dropoff[latitude]=${dest.lat}&dropoff[longitude]=${dest.lng}`;
    nativeUrl = isAndroid
      ? `intent://?action=setPickup&pickup[latitude]=${pickup.lat}&pickup[longitude]=${pickup.lng}&dropoff[formatted_address]=${enc(dropName)}&dropoff[latitude]=${dest.lat}&dropoff[longitude]=${dest.lng}#Intent;scheme=uber;package=com.ubercab;S.browser_fallback_url=${enc(webUrl)};end`
      : `uber://?action=setPickup&pickup[latitude]=${pickup.lat}&pickup[longitude]=${pickup.lng}&dropoff[formatted_address]=${enc(dropName)}&dropoff[latitude]=${dest.lat}&dropoff[longitude]=${dest.lng}`;
  } else {
    webUrl = `https://www.rapido.bike/?pickup_lat=${pickup.lat}&pickup_lng=${pickup.lng}&drop_lat=${dest.lat}&drop_lng=${dest.lng}&drop_name=${enc(dropName)}`;
    nativeUrl = isAndroid
      ? `intent://book?pickup_lat=${pickup.lat}&pickup_lng=${pickup.lng}&drop_lat=${dest.lat}&drop_lng=${dest.lng}&drop_name=${enc(dropName)}#Intent;scheme=rapido;package=com.rapido.passenger;S.browser_fallback_url=${enc(webUrl)};end`
      : `rapido://book?pickup_lat=${pickup.lat}&pickup_lng=${pickup.lng}&drop_lat=${dest.lat}&drop_lng=${dest.lng}&drop_name=${enc(dropName)}`;
  }

  if (isAndroid || isIOS) {
    return { primaryUrl: nativeUrl, webUrl, isMobileApp: true };
  }
  return { primaryUrl: webUrl, webUrl, isMobileApp: false };
}

function openRideVehicleModal(providerLabel, rideUrl, wakeAcquired) {
  if ($('ride-vehicle-provider-name')) {
    $('ride-vehicle-provider-name').textContent = providerLabel;
  }
  if ($('ride-vehicle-provider-badge')) {
    $('ride-vehicle-provider-badge').textContent = `${providerLabel} · Route Guard Active`;
  }
  if ($('ride-wake-lock-badge')) {
    $('ride-wake-lock-badge').textContent = wakeAcquired ? 'Screen Wake Lock ON' : 'Background Tracking ON';
  }
  if ($('ride-open-link-fallback') && rideUrl) {
    $('ride-open-link-fallback').href = rideUrl;
    $('ride-open-link-fallback').textContent = `Open ${providerLabel} Ride App / Web ↗`;
  }
  if ($('ride-vehicle-input')) {
    $('ride-vehicle-input').value = state.activeJourney?.vehicleNumber || '';
  }
  $('modal-ride-vehicle')?.classList.remove('hidden');
  setTimeout(() => $('ride-vehicle-input')?.focus(), 100);
}

async function syncQuickRideToJourney(destText, preselectedPlace = null) {
  const trimmed = String(destText || $('quick-ride-dest')?.value || '').trim();
  if (!trimmed) {
    showToast('Please enter a drop destination first.', 'error');
    $('quick-ride-dest')?.focus();
    return;
  }

  try {
    if ($('planner-to')) $('planner-to').value = trimmed;
    if (state.gps.lastCoords && state.gps.lastAddress && $('planner-from')) {
      $('planner-from').value = state.gps.lastAddress;
      state.planner.origin = {
        lat: state.gps.lastCoords.lat,
        lng: state.gps.lastCoords.lng,
        label: state.gps.lastAddress,
      };
    }
    const anchor = state.gps.lastCoords || state.planner.origin;
    const resolvedDest =
      preselectedPlace ||
      (state.quickRidePlace && state.quickRidePlace.label === trimmed ? state.quickRidePlace : null) ||
      (await geocodeLocation(trimmed, anchor));
    state.planner.destination = resolvedDest;
    if ($('planner-to') && resolvedDest?.label) {
      $('planner-to').value = resolvedDest.label;
    }

    switchAppTab('sec-start-journey', true);
    showToast(`Route synced to Journey: ${resolvedDest?.label || trimmed}`, 'success');
  } catch (err) {
    switchAppTab('sec-start-journey', true);
    showToast(err.message || 'Could not resolve destination on Journey planner.', 'info');
  }
}

async function launchQuickSafeRide(provider) {
  const destInput = $('quick-ride-dest');
  const destText = destInput?.value.trim() || '';
  if (!destText) {
    showToast('Please enter your destination first.', 'error');
    destInput?.focus();
    return;
  }

  const providerLabel = provider === 'ola' ? 'Ola' : provider === 'uber' ? 'Uber' : 'Rapido';
  const isMobile = /android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

  // On desktop/laptop, reserve a loading window synchronously so Chrome never blocks _blank after async awaits
  let rideTab = null;
  if (!isMobile) {
    rideTab = window.open('', '_blank');
    if (rideTab) {
      try {
        rideTab.document.write(
          `<!doctype html><title>Opening ${providerLabel}...</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#070B14;color:#FACC15;font-family:system-ui,sans-serif;text-align:center;"><div><h2 style="color:#5CA2FF;">Launching ${providerLabel}...</h2><p style="color:#F5C26B;">SANKET Live Route Guard &amp; Wake Lock armed.</p></div></body>`
        );
      } catch {}
    }
  }

  try {
    const gpsCoords = await getCurrentGpsCoordsPromise();
    const pickup = {
      lat: gpsCoords.lat,
      lng: gpsCoords.lng,
      label: gpsCoords.label || state.gps.lastAddress || 'Current GPS Location',
    };

    const dest =
      state.quickRidePlace && state.quickRidePlace.label === destText
        ? state.quickRidePlace
        : await geocodeLocation(destText, pickup);

    const routes = await computeAlternativeRoutes(pickup, dest);
    const route = routes[0];

    state.planner.origin = pickup;
    state.planner.destination = dest;
    state.planner.route = route;
    if ($('planner-from')) $('planner-from').value = pickup.label;
    if ($('planner-to')) $('planner-to').value = dest.label;

    const res = await apiRequest('/api/journeys/start', {
      method: 'POST',
      body: JSON.stringify({
        userId: state.user?.id || 'usr_priya_demo',
        userName: state.user?.name || 'Priya Sharma',
        origin: pickup,
        destination: dest,
        routePath: route.path,
        etaText: route.etaText,
        distanceText: route.distanceText,
        contacts: state.contacts,
        notifyContactsOnStart: true,
        rideProvider: providerLabel,
        source: `quick_safe_ride_${provider}`,
      }),
    });

    state.activeJourney = res.journey;
    state.journeys = [res.journey, ...state.journeys.filter((x) => x.id !== res.journey.id)];
    state.simStep = 0;
    state.lastAutoWhatsappAlert = null;
    startDurationTicker();
    startGpsWatch();
    const wakeAcquired = await acquireWakeLock();
    renderDashboard();
    renderLiveTracking();
    renderHistory();

    const links = buildRideRedirectUrl(provider, pickup, dest);
    if (isMobile) {
      const a = document.createElement('a');
      a.href = links.primaryUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } else if (rideTab && !rideTab.closed) {
      rideTab.location.href = links.webUrl;
      try {
        rideTab.opener = null;
      } catch {}
    } else {
      window.open(links.webUrl, '_blank', 'noopener,noreferrer');
    }

    showToast(`${providerLabel} opened! SANKET deviation tracking & Wake Lock active.`, 'success');
    switchAppTab('sec-start-journey', true);
    if (provider !== 'rapido') {
      openRideVehicleModal(providerLabel, links.primaryUrl || links.webUrl, wakeAcquired);
    }
  } catch (err) {
    if (rideTab && !rideTab.closed) {
      try {
        rideTab.close();
      } catch {}
    }
    showToast(err.message || 'Could not start Quick Safe Ride.', 'error');
  }
}

async function triggerSos() {
  try {
    const freshLoc = await getCurrentGpsCoordsPromise();
    const loc = freshLoc || state.activeJourney?.lastLocation || state.gps.lastCoords || {
      lat: 12.9784,
      lng: 77.6408,
      address: state.gps.lastAddress,
    };
    const res = await apiRequest('/api/alerts/sos', {
      method: 'POST',
      body: JSON.stringify({
        journeyId: state.activeJourney?.id,
        userId: state.user?.id || 'usr_priya_demo',
        userName: state.user?.name || 'Priya Sharma',
        location: loc,
        contacts: state.contacts,
        rideProvider: state.activeJourney?.rideProvider,
        vehicleNumber: state.activeJourney?.vehicleNumber,
      }),
    });
    if (state.activeJourney) {
      state.activeJourney.status = 'alert_sent';
      renderLiveTracking();
      renderDashboard();
    }
    await loadNotifications();
    showSosResult(res.alert);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function showSosResult(alert) {
  $('sos-modal-summary').textContent =
    alert.mode === 'live'
      ? `${alert.reason} (Sent via Live WhatsApp & SIM/Gateway SMS API)`
      : `${alert.reason} (Demo Mode — tap Open WhatsApp or Send SIM SMS below to dispatch live location)`;
  $('sos-modal-deliveries').innerHTML = (alert.deliveries || [])
    .map(
      (d) => `
      <div class="glass-card contact-row-card" style="padding:10px 14px;">
        <div><strong>${escapeHtml(d.contactName)}</strong><span> · ${escapeHtml(d.channel)}</span></div>
        ${
          d.whatsappUrl
            ? `<a href="${escapeHtml(d.whatsappUrl)}" target="_blank" rel="noopener noreferrer" class="priority-pill">Open WhatsApp</a>`
            : d.smsUrl
            ? `<a href="${escapeHtml(d.smsUrl)}" class="priority-pill secondary">Send SIM SMS</a>`
            : `<span class="priority-pill">${escapeHtml(d.status)}</span>`
        }
      </div>`
    )
    .join('');
  $('modal-sos-result').classList.remove('hidden');
}

const APP_TABS = new Set([
  'sec-start-journey',
  'sec-live-tracking',
  'sec-contacts',
  'sec-history',
  'sec-settings',
]);

function isStandaloneApp() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.navigator.standalone === true ||
    new URLSearchParams(window.location.search).get('mode') === 'app'
  );
}

function setStandaloneScreen(screenId) {
  if (!document.body.classList.contains('is-standalone-app')) return;
  const isHome = screenId === 'top' || screenId === 'sec-dashboard';
  $('sec-dashboard')?.classList.toggle('standalone-screen-active', isHome);
  $('sec-app-workspace')?.classList.toggle('standalone-screen-active', !isHome);

  const activeNavKey = isHome ? 'sec-dashboard' : screenId;
  document.querySelectorAll('.standalone-tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.standaloneTarget === activeNavKey);
  });
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function applyPwaInstallState() {
  const standalone = isStandaloneApp();
  if (standalone) {
    document.body.classList.add('is-standalone-app', 'pwa-installed');
    try {
      localStorage.setItem('sheguard_pwa_installed', '1');
    } catch {
      // Ignore storage failures
    }
    setStandaloneScreen('sec-dashboard');
    return;
  }

  try {
    if (localStorage.getItem('sheguard_pwa_installed') === '1') {
      document.body.classList.add('pwa-installed');
    }
  } catch {
    // Ignore storage failures
  }

  if (typeof navigator.getInstalledRelatedApps === 'function') {
    navigator
      .getInstalledRelatedApps()
      .then((apps) => {
        if (Array.isArray(apps) && apps.length > 0) {
          document.body.classList.add('pwa-installed');
          try {
            localStorage.setItem('sheguard_pwa_installed', '1');
          } catch {}
        }
      })
      .catch(() => {});
  }
}

function switchAppTab(tabId, scrollToWorkspace = false) {
  if (!APP_TABS.has(tabId)) return;
  setStandaloneScreen(tabId);

  document.querySelectorAll('.app-tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === tabId);
  });
  document.querySelectorAll('.app-tab-btn[data-app-tab]').forEach((btn) => {
    const isActive = btn.dataset.appTab === tabId;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      btn.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'center' });
    }
  });
  document.querySelectorAll('.nav-link[data-sec]').forEach((l) => {
    l.classList.toggle('active', l.dataset.sec === tabId);
  });

  if (scrollToWorkspace && !document.body.classList.contains('is-standalone-app')) {
    $('sec-app-workspace')?.scrollIntoView({ behavior: 'smooth' });
  }

  if (tabId === 'sec-start-journey') {
    setTimeout(() => {
      previewPlannerRoute();
      $('planner-map-canvas')?._lmap?.invalidateSize();
    }, 60);
  } else if (tabId === 'sec-live-tracking') {
    setTimeout(() => {
      renderLiveTracking();
      $('live-map-canvas')?._lmap?.invalidateSize();
    }, 60);
  }
}

function bindEvents() {
  // Standalone bottom tab navigation
  document.querySelectorAll('.standalone-tab-btn[data-standalone-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.standaloneTarget;
      if (target === 'sec-dashboard') {
        setStandaloneScreen('sec-dashboard');
      } else {
        switchAppTab(target, false);
      }
    });
  });

  // App Tab switcher inside embedded App Frame
  document.querySelectorAll('.app-tab-btn[data-app-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchAppTab(btn.dataset.appTab, false));
  });

  // Intercept any anchor link targeting Home/Dashboard or an App Tab
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', (e) => {
      const targetId = anchor.getAttribute('href').slice(1);
      if (document.body.classList.contains('is-standalone-app') && (targetId === 'top' || targetId === 'sec-dashboard')) {
        e.preventDefault();
        setStandaloneScreen('sec-dashboard');
        $('mobile-drawer')?.classList.add('hidden');
        return;
      }
      if (APP_TABS.has(targetId)) {
        e.preventDefault();
        switchAppTab(targetId, true);
        $('mobile-drawer')?.classList.add('hidden');
      }
    });
  });

  $('btn-toggle-app-fullscreen')?.addEventListener('click', () => {
    const frame = $('app-window-frame');
    if (!frame) return;
    const isFull = frame.classList.toggle('fullscreen-app');
    $('btn-toggle-app-fullscreen').textContent = isFull ? '✕ Exit Full App' : '⛶ Full App';
    setTimeout(() => {
      $('planner-map-canvas')?._lmap?.invalidateSize();
      $('live-map-canvas')?._lmap?.invalidateSize();
    }, 80);
  });

  // Nav highlighting & mobile drawer
  document.querySelectorAll('.nav-link[data-sec]').forEach((link) => {
    link.addEventListener('click', () => {
      document.querySelectorAll('.nav-link[data-sec]').forEach((l) => {
        l.classList.toggle('active', l.dataset.sec === link.dataset.sec);
      });
      $('mobile-drawer')?.classList.add('hidden');
    });
  });
  $('btn-mobile-menu')?.addEventListener('click', () => {
    $('mobile-drawer')?.classList.toggle('hidden');
  });

  // Auth modal controls
  $('btn-open-auth').addEventListener('click', () => openAuthModal('login'));
  $('btn-close-auth-modal').addEventListener('click', closeAuthModal);
  document.querySelectorAll('.auth-tab').forEach((t) => {
    t.addEventListener('click', () => setAuthPanel(t.dataset.authMode));
  });
  document.querySelectorAll('.pw-eye-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = $(btn.dataset.target);
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });

  $('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-error').classList.add('hidden');
    try {
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: $('login-identifier').value.trim(),
          password: $('login-password').value,
        }),
      });
      saveSession(res.token, res.user, $('login-remember').checked);
      closeAuthModal();
      showToast(`Signed in as ${res.user.name}`, 'success');
      await hydrateWebsiteFeatures(res.user);
    } catch (err) {
      $('login-error').textContent = err.message;
      $('login-error').classList.remove('hidden');
    }
  });

  $('form-signup').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('signup-error').classList.add('hidden');
    try {
      const res = await apiRequest('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          name: $('signup-name').value.trim(),
          phone: $('signup-phone').value.trim(),
          password: $('signup-password').value,
          role: 'user',
        }),
      });
      saveSession(res.token, res.user, true);
      closeAuthModal();
      showToast('Account created!', 'success');
      await hydrateWebsiteFeatures(res.user);
    } catch (err) {
      $('signup-error').textContent = err.message;
      $('signup-error').classList.remove('hidden');
    }
  });

  $('btn-google-login').addEventListener('click', async () => {
    try {
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'priya@sheguard.app', password: 'Password123!' }),
      });
      saveSession(res.token, res.user, true);
      closeAuthModal();
      showToast('Signed in as Priya Sharma', 'success');
      await hydrateWebsiteFeatures(res.user);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btn-otp-login-start').addEventListener('click', async () => {
    const idf = $('login-identifier').value.trim() || '+91 9876543210';
    state.pendingOtpIdentifier = idf;
    const otp = await apiRequest('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ identifier: idf, purpose: 'login' }),
    });
    $('otp-target-label').textContent = idf;
    $('demo-otp-banner').textContent = `Demo OTP: ${otp.demoOtp}`;
    $('demo-otp-banner').classList.remove('hidden');
    setAuthPanel('otp');
  });

  $('btn-resend-otp').addEventListener('click', async () => {
    const otp = await apiRequest('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ identifier: state.pendingOtpIdentifier || '+91 9876543210' }),
    });
    $('demo-otp-banner').textContent = `Demo OTP: ${otp.demoOtp}`;
  });
  $('btn-otp-back').addEventListener('click', () => setAuthPanel('login'));

  $('form-otp').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('otp-error').classList.add('hidden');
    try {
      const res = await apiRequest('/api/auth/otp-login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: state.pendingOtpIdentifier,
          code: $('otp-code-input').value.trim(),
        }),
      });
      saveSession(res.token, res.user, true);
      closeAuthModal();
      await hydrateWebsiteFeatures(res.user);
    } catch (err) {
      $('otp-error').textContent = err.message;
      $('otp-error').classList.remove('hidden');
    }
  });

  $('btn-goto-forgot').addEventListener('click', () => {
    state.forgotStep = 1;
    $('forgot-step-2').classList.add('hidden');
    $('btn-forgot-submit').textContent = 'Send OTP →';
    setAuthPanel('forgot');
  });
  $('btn-forgot-back').addEventListener('click', () => setAuthPanel('login'));

  $('form-forgot').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('forgot-error').classList.add('hidden');
    const idf = $('forgot-identifier').value.trim();
    try {
      if (state.forgotStep === 1) {
        const otp = await apiRequest('/api/auth/request-otp', {
          method: 'POST',
          body: JSON.stringify({ identifier: idf, purpose: 'reset' }),
        });
        state.forgotStep = 2;
        $('forgot-step-2').classList.remove('hidden');
        $('forgot-demo-otp').textContent = `Demo OTP: ${otp.demoOtp}`;
        $('forgot-demo-otp').classList.remove('hidden');
        $('btn-forgot-submit').textContent = 'Reset Password →';
      } else {
        await apiRequest('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            identifier: idf,
            code: $('forgot-otp-code').value.trim(),
            newPassword: $('forgot-new-password').value,
          }),
        });
        showToast('Password updated. Please login.', 'success');
        setAuthPanel('login');
      }
    } catch (err) {
      $('forgot-error').textContent = err.message;
      $('forgot-error').classList.remove('hidden');
    }
  });

  $('btn-logout').addEventListener('click', async () => {
    clearSession();
    showToast('Signed out.', 'info');
    await hydrateWebsiteFeatures(null);
  });

  $('card-current-location').addEventListener('click', () => detectBrowserGps(false));

  // Overview quick-navigation cards
  document.querySelectorAll('.app-card-tap[data-go-tab]').forEach((card) => {
    card.addEventListener('click', () => switchAppTab(card.dataset.goTab, true));
  });

  // Escape & backdrop dismiss for modals (except mandatory deviation confirm)
  ['modal-auth', 'modal-sos-result', 'modal-install-app', 'modal-ride-vehicle'].forEach((id) => {
    $(id)?.addEventListener('click', (e) => {
      if (e.target === $(id)) $(id).classList.add('hidden');
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ['modal-auth', 'modal-sos-result', 'modal-install-app', 'modal-ride-vehicle'].forEach((id) =>
        $(id)?.classList.add('hidden')
      );
    }
  });

  // Quick Safe Ride buttons (Rapido, Ola, Uber), auto-navigate to Journey, & Vehicle modal
  let quickRideProviderPointerTs = 0;
  document.querySelectorAll('.ride-provider-btn[data-ride-provider]').forEach((btn) => {
    btn.addEventListener('pointerdown', () => {
      quickRideProviderPointerTs = Date.now();
    });
    btn.addEventListener('click', () => {
      quickRideProviderPointerTs = Date.now();
      launchQuickSafeRide(btn.dataset.rideProvider);
    });
  });

  $('quick-ride-dest')?.addEventListener('input', () => {
    state.quickRidePlace = null;
  });

  $('quick-ride-dest')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      syncQuickRideToJourney(e.target.value, state.quickRidePlace);
    }
  });

  $('quick-ride-dest')?.addEventListener('change', (e) => {
    const val = e.target.value.trim();
    if (!val) return;
    setTimeout(() => {
      // Avoid hijacking when user clicked Rapido / Ola / Uber right after typing
      if (Date.now() - quickRideProviderPointerTs < 650) return;
      if (document.activeElement?.closest('.ride-provider-btn')) return;
      syncQuickRideToJourney(val, state.quickRidePlace);
    }, 120);
  });

  $('btn-quick-ride-journey')?.addEventListener('pointerdown', () => {
    quickRideProviderPointerTs = Date.now();
  });

  $('btn-quick-ride-journey')?.addEventListener('click', () => {
    syncQuickRideToJourney($('quick-ride-dest')?.value, state.quickRidePlace);
  });

  $('btn-edit-ride-vehicle')?.addEventListener('click', () => {
    if (!state.activeJourney) return;
    const prov = state.activeJourney.rideProvider || 'Ride';
    const links = buildRideRedirectUrl(
      prov.toLowerCase(),
      state.activeJourney.origin || { lat: 12.9784, lng: 77.6408 },
      state.activeJourney.destination || { lat: 12.9756, lng: 77.6066, label: 'Drop Location' }
    );
    openRideVehicleModal(prov, links.primaryUrl || links.webUrl, Boolean(state.wakeLock));
  });

  $('btn-skip-ride-vehicle')?.addEventListener('click', () => {
    $('modal-ride-vehicle')?.classList.add('hidden');
  });

  $('form-ride-vehicle')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const vehicleNumber = $('ride-vehicle-input')?.value.trim().toUpperCase();
    if (!vehicleNumber) return;
    try {
      if (state.activeJourney) {
        const res = await apiRequest(`/api/journeys/${state.activeJourney.id}/vehicle`, {
          method: 'POST',
          body: JSON.stringify({
            vehicleNumber,
            rideProvider: state.activeJourney.rideProvider,
          }),
        });
        if (res.journey) {
          state.activeJourney = res.journey;
        } else {
          state.activeJourney.vehicleNumber = vehicleNumber;
        }
      }
      renderDashboard();
      $('modal-ride-vehicle')?.classList.add('hidden');
      showToast(`Vehicle ${vehicleNumber} saved! Included in parent WhatsApp alerts.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Re-acquire Screen Wake Lock when tab becomes visible during an active journey
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.activeJourney && state.activeJourney.status !== 'completed') {
      acquireWakeLock();
    }
  });

  // Route preset quick-fill chips
  document.querySelectorAll('.preset-chip[data-preset]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const preset = DEMO_PRESETS[chip.dataset.preset];
      if (!preset) return;
      document.querySelectorAll('.preset-chip[data-preset]').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      $('planner-from').value = preset.origin.label;
      $('planner-to').value = preset.destination.label;
      state.planner.origin = preset.origin;
      state.planner.destination = preset.destination;
      previewPlannerRoute();
    });
  });

  // Quick share live location on WhatsApp & Mobile SIM SMS
  async function getFreshLiveShareInfo() {
    const fresh = await getCurrentGpsCoordsPromise();
    const loc = fresh || state.activeJourney?.lastLocation || state.gps.lastCoords || state.planner.origin;
    const lat = Number((loc?.lat ?? 26.7306).toFixed(6));
    const lng = Number((loc?.lng ?? 83.4333).toFixed(6));
    if (state.activeJourney && fresh) {
      state.activeJourney.lastLocation = { lat, lng, timestamp: new Date().toISOString() };
      renderLiveTracking();
    }
    const mapUrl = `https://www.google.com/maps?q=${lat},${lng}`;
    const veh = state.activeJourney?.vehicleNumber ? ` | Vehicle: ${state.activeJourney.vehicleNumber}` : '';
    const prov = state.activeJourney?.rideProvider ? ` (${state.activeJourney.rideProvider})` : '';
    const msg = `SANKET Live Location Update${prov}${veh}\nArea: ${loc?.label || state.gps.lastAddress || 'Current GPS'}\nLive GPS: ${lat}, ${lng}\nTrack on Map: ${mapUrl}`;
    return { lat, lng, msg };
  }

  $('btn-live-share-wa')?.addEventListener('click', async () => {
    const waWin = window.open('', '_blank');
    const { msg } = await getFreshLiveShareInfo();
    const primaryContact = state.contacts.find((c) => c.notifyWhatsapp !== false) || state.contacts[0];
    const digits = String(primaryContact?.phone || '').replace(/[^\d]/g, '');
    const waDigits = digits.length === 10 ? `91${digits}` : digits;
    const waUrl = waDigits
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    if (waWin && !waWin.closed) {
      waWin.location.href = waUrl;
      try {
        waWin.opener = null;
      } catch {}
    } else {
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    }
    showToast('Live GPS location prepared for WhatsApp!', 'success');
  });

  $('btn-live-share-sms')?.addEventListener('click', async () => {
    const { msg } = await getFreshLiveShareInfo();
    const firstPhone = state.contacts[0]?.phone ? String(state.contacts[0].phone).replace(/[^\d+]/g, '') : '';
    window.location.href = `sms:${firstPhone}?body=${encodeURIComponent(msg)}`;
  });

  // Start Journey Planner
  $('btn-detect-gps').addEventListener('click', () => {
    detectBrowserGps(false);
    if (state.gps.lastAddress) $('planner-from').value = state.gps.lastAddress;
    previewPlannerRoute();
  });
  $('btn-preview-route').addEventListener('click', previewPlannerRoute);
  $('planner-to').addEventListener('change', previewPlannerRoute);

  $('btn-start-journey-go').addEventListener('click', async () => {
    await previewPlannerRoute();
    const route = state.planner.route;
    if (!route) return;
    try {
      const res = await apiRequest('/api/journeys/start', {
        method: 'POST',
        body: JSON.stringify({
          userId: state.user?.id || 'usr_priya_demo',
          userName: state.user?.name || 'Priya Sharma',
          origin: state.planner.origin,
          destination: state.planner.destination,
          routePath: route.path,
          etaText: route.etaText,
          distanceText: route.distanceText,
          contacts: state.contacts,
          notifyContactsOnStart: true,
        }),
      });
      state.activeJourney = res.journey;
      state.journeys = [res.journey, ...state.journeys.filter((x) => x.id !== res.journey.id)];
      state.simStep = 0;
      state.lastAutoWhatsappAlert = null;
      startDurationTicker();
      startGpsWatch();
      await acquireWakeLock();
      renderDashboard();
      renderLiveTracking();
      renderHistory();
      showToast('Journey started! Live tracking active.', 'success');
      switchAppTab('sec-live-tracking', false);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Live Tracking Stop & Direct Deviation Test
  $('btn-stop-journey').addEventListener('click', async () => {
    if (!state.activeJourney) return showToast('No active journey running.', 'info');
    try {
      await apiRequest(`/api/journeys/${encodeURIComponent(state.activeJourney.id)}/stop`, { method: 'POST' });
    } catch (err) {
      if (!String(err?.message || '').toLowerCase().includes('not found')) {
        showToast(err.message || 'Could not stop journey.', 'error');
        return;
      }
    }
    stopGpsWatch();
    await releaseWakeLock();
    clearInterval(state.durationTimerId);
    state.activeJourney = null;
    state.lastAutoWhatsappAlert = null;
    await loadJourneys();
    showToast('Journey stopped safely.', 'success');
  });

  async function simulateDeviationPing() {
    if (!state.activeJourney?.routePath?.length) {
      return showToast('Start a journey first in Plan Journey.', 'info');
    }
    try {
      const pt = state.activeJourney.lastLocation || state.activeJourney.routePath[0];
      // ~150m north offset (> 100m threshold)
      await pushLocationUpdate(Number((pt.lat + 0.0014).toFixed(6)), Number((pt.lng + 0.0002).toFixed(6)), 10);
    } catch (err) {
      showToast(err.message || 'Could not simulate deviation.', 'error');
    }
  }

  $('btn-live-sim-walk')?.addEventListener('click', async () => {
    if (!state.activeJourney?.routePath?.length) {
      return showToast('Start a journey first in Plan Journey.', 'info');
    }
    try {
      state.simStep = Math.min(state.activeJourney.routePath.length - 1, state.simStep + 1);
      const pt = state.activeJourney.routePath[state.simStep];
      await pushLocationUpdate(pt.lat, pt.lng, 10);
      showToast(`Live position updated (${state.simStep + 1}/${state.activeJourney.routePath.length})`, 'info');
    } catch (err) {
      showToast(err.message || 'Could not update route position.', 'error');
    }
  });

  $('btn-live-sim-deviate').addEventListener('click', simulateDeviationPing);

  // SOS Buttons
  $('btn-hero-sos-home').addEventListener('click', triggerSos);
  $('btn-hero-sos').addEventListener('click', triggerSos);
  $('btn-mini-sos').addEventListener('click', triggerSos);
  $('btn-footer-sos')?.addEventListener('click', triggerSos);
  $('btn-close-sos-modal').addEventListener('click', () => $('modal-sos-result').classList.add('hidden'));

  // Deviation Modal
  $('btn-dev-safe').addEventListener('click', () => handleDeviation('safe'));
  $('btn-dev-alert').addEventListener('click', () => handleDeviation('alert'));

  // Emergency Contacts CRUD
  $('btn-add-contact')?.addEventListener('click', () => {
    $('contact-edit-id').value = '';
    $('form-contact')?.reset();
    if ($('contact-wa-path')) $('contact-wa-path').checked = true;
    $('form-contact')?.classList.remove('hidden');
    $('form-contact')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    $('contact-name')?.focus();
  });
  $('btn-cancel-contact')?.addEventListener('click', () => $('form-contact')?.classList.add('hidden'));

  $('form-contact')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const id = $('contact-edit-id').value;
      const payload = {
        name: $('contact-name').value.trim(),
        phone: $('contact-phone').value.trim(),
        priority: $('contact-priority').value,
        notifyWhatsapp: $('contact-wa-path').checked,
      };
      if (!payload.name || !payload.phone) {
        return showToast('Please enter both contact name and phone number.', 'error');
      }
      if (id) {
        await apiRequest(`/api/contacts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
      } else {
        await apiRequest('/api/contacts', { method: 'POST', body: JSON.stringify(payload) });
      }
      $('form-contact').classList.add('hidden');
      await loadContacts();
      showToast('Contact saved.', 'success');
    } catch (err) {
      showToast(err.message || 'Could not save contact.', 'error');
    }
  });

  $('contacts-list')?.addEventListener('click', async (e) => {
    const editId = e.target.closest('[data-edit-contact]')?.dataset.editContact;
    const delId = e.target.closest('[data-del-contact]')?.dataset.delContact;
    if (editId) {
      const c = state.contacts.find((x) => x.id === editId);
      if (!c) return;
      $('contact-edit-id').value = c.id;
      $('contact-name').value = c.name;
      $('contact-phone').value = c.phone;
      $('contact-priority').value = c.priority || 'Primary';
      $('contact-wa-path').checked = c.notifyWhatsapp !== false;
      $('form-contact').classList.remove('hidden');
      $('form-contact').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      $('contact-name')?.focus();
    } else if (delId) {
      try {
        await apiRequest(`/api/contacts/${encodeURIComponent(delId)}`, { method: 'DELETE' });
        await loadContacts();
        showToast('Contact deleted.', 'info');
      } catch (err) {
        showToast(err.message || 'Could not delete contact.', 'error');
      }
    }
  });

  $('history-list')?.addEventListener('click', async (e) => {
    const delId = e.target.closest('[data-del-journey]')?.dataset.delJourney;
    if (!delId) return;
    try {
      await apiRequest(`/api/journeys/${encodeURIComponent(delId)}`, { method: 'DELETE' });
    } catch (err) {
      if (!String(err?.message || '').toLowerCase().includes('not found')) {
        showToast(err.message || 'Could not delete journey.', 'error');
        return;
      }
    }
    if (state.activeJourney?.id === delId) {
      stopGpsWatch();
      clearInterval(state.durationTimerId);
      await releaseWakeLock();
      state.activeJourney = null;
    }
    await loadJourneys();
    showToast('Journey deleted from history.', 'info');
  });

  $('btn-clear-history')?.addEventListener('click', async () => {
    if (!state.journeys.length) return;
    try {
      await apiRequest(`/api/journeys?userId=${encodeURIComponent(state.user?.id || 'usr_priya_demo')}`, { method: 'DELETE' });
      if (state.activeJourney) {
        stopGpsWatch();
        clearInterval(state.durationTimerId);
        await releaseWakeLock();
        state.activeJourney = null;
      }
      await loadJourneys();
      showToast('Journey history cleared.', 'info');
    } catch (err) {
      showToast(err.message || 'Could not clear journey history.', 'error');
    }
  });

  // UP Emergency Helpline Quick-Add Buttons
  document.querySelectorAll('.btn-up-add[data-up-phone]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.upName;
      const phone = btn.dataset.upPhone;
      const exists = state.contacts.some((c) => String(c.phone).replace(/[^\d]/g, '') === phone);
      if (exists) {
        return showToast(`${name} is already in your Emergency Contacts.`, 'info');
      }
      try {
        await apiRequest('/api/contacts', {
          method: 'POST',
          body: JSON.stringify({
            name,
            phone,
            priority: 'Primary',
            notifySms: true,
            notifyWhatsapp: false,
          }),
        });
        await loadContacts();
        showToast(`${name} added to Emergency Contacts.`, 'success');
      } catch (err) {
        showToast(err.message || `Could not add ${name}.`, 'error');
      }
    });
  });

  // Settings
  $('set-threshold').addEventListener('input', (e) => {
    $('set-threshold-val').textContent = `${e.target.value}m`;
  });

  $('set-timer')?.addEventListener('input', (e) => {
    if ($('set-timer-val')) $('set-timer-val').textContent = `${e.target.value}s`;
  });

  $('form-settings').addEventListener('submit', async (e) => {
    e.preventDefault();
    const updated = {
      deviationThresholdMeters: Number($('set-threshold').value),
      confirmationTimeoutSeconds: Number($('set-timer')?.value || 30),
      persistentCount: Number($('set-persistent').value),
      autoWhatsappOnPathChange: $('set-auto-wa-path').checked,
      sms: $('set-sms').checked,
      whatsapp: $('set-wa').checked,
    };
    state.confirmationTimeoutSeconds = updated.confirmationTimeoutSeconds;
    await apiRequest('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(updated),
    });
    if (state.activeJourney) {
      state.activeJourney.alertSettings = {
        ...(state.activeJourney.alertSettings || {}),
        ...updated,
      };
    }
    await loadSettings();
    renderLiveTracking();
    showToast('Settings saved.', 'success');
  });

  // App Installation (PWA)
  async function promptInstallApp() {
    if (isStandaloneApp()) {
      document.body.classList.add('pwa-installed', 'is-standalone-app');
      return;
    }
    if (state.deferredInstallPrompt) {
      const promptEvent = state.deferredInstallPrompt;
      state.deferredInstallPrompt = null;
      promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
      if (choice.outcome === 'accepted') {
        document.body.classList.add('pwa-installed');
        try {
          localStorage.setItem('sheguard_pwa_installed', '1');
        } catch {}
        $('modal-install-app')?.classList.add('hidden');
        showToast('Installing SANKET app...', 'success');
        return;
      }
    }
    const descEl = $('install-modal-desc');
    if (descEl) {
      descEl.textContent = state.deferredInstallPrompt
        ? 'Tap Install Now below to add SANKET to your device.'
        : 'Use your browser menu (Install app / Add to Home screen) to install SANKET on Android, iOS, or Desktop.';
    }
    $('modal-install-app')?.classList.remove('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    if (!isStandaloneApp()) {
      document.body.classList.remove('pwa-installed');
      try {
        localStorage.removeItem('sheguard_pwa_installed');
      } catch {}
    }
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    document.body.classList.add('pwa-installed');
    try {
      localStorage.setItem('sheguard_pwa_installed', '1');
    } catch {}
    $('modal-install-app')?.classList.add('hidden');
    showToast('SANKET installed successfully!', 'success');
  });

  document.querySelectorAll('.btn-install-app').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('mobile-drawer')?.classList.add('hidden');
      promptInstallApp();
    });
  });

  $('btn-close-install-modal')?.addEventListener('click', () => {
    $('modal-install-app')?.classList.add('hidden');
  });

  $('btn-confirm-pwa-install')?.addEventListener('click', async () => {
    if (state.deferredInstallPrompt) {
      await promptInstallApp();
    } else {
      $('modal-install-app')?.classList.add('hidden');
      showToast('Open your browser menu (⋮ or Share) and select "Install app" / "Add to Home Screen".', 'info');
    }
  });

  // Manual App & Cache Refresh (helpful in standalone installed PWA or after updates)
  $('btn-refresh-app')?.addEventListener('click', async () => {
    showToast('Refreshing SANKET...', 'info');
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update().catch(() => {});
      }
    } catch {}
    window.location.reload();
  });
}

async function bootstrap() {
  // Always start from the Home Page top
  if (window.location.hash) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  window.scrollTo(0, 0);

  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !swReloading) {
        swReloading = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker
      .register('./sw.js?v=23', { updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch(() => {});
  }

  applyPwaInstallState();
  bindEvents();
  try {
    state.config = await apiRequest('/api/config');
    await initMapsService(state.config.googleMaps);
  } catch {
    await initMapsService({ configured: false });
  }

  let activeUser = null;
  const token = getSavedToken();
  const saved = getSavedUser();
  if (token && saved) {
    try {
      const me = await apiRequest('/api/auth/me');
      updateSavedUser(me.user);
      activeUser = me.user;
    } catch {
      clearSession();
    }
  }

  await hydrateWebsiteFeatures(activeUser);
}

bootstrap();
