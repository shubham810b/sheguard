const TOKEN_KEY = 'sheguard_auth_token';
const USER_KEY = 'sheguard_auth_user';
const STATIC_STORE_KEY = 'sheguard_static_db_v1';
let memoryStaticDb = null;

function safeSetItem(storage, key, val) {
  try {
    storage.setItem(key, val);
    return true;
  } catch {
    return false;
  }
}

export function getSavedToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function getSavedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY) || sessionStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSession(token, user, remember = true) {
  clearSession();
  const storage = remember ? localStorage : sessionStorage;
  if (token) safeSetItem(storage, TOKEN_KEY, token);
  if (user) safeSetItem(storage, USER_KEY, JSON.stringify(user));
}

export function updateSavedUser(user) {
  if (!user) return;
  try {
    if (localStorage.getItem(USER_KEY)) {
      safeSetItem(localStorage, USER_KEY, JSON.stringify(user));
    } else if (sessionStorage.getItem(USER_KEY)) {
      safeSetItem(sessionStorage, USER_KEY, JSON.stringify(user));
    }
  } catch {
    // Ignore storage access errors
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  } catch {
    // Ignore storage access errors
  }
}

// =========================================================
// STATIC FALLBACK ENGINE (FOR GITHUB PAGES / STATIC HOSTING)
// =========================================================
function compactStaticDb(db) {
  if (!db) return db;
  if (Array.isArray(db.journeys)) {
    db.journeys = db.journeys.slice(0, 12).map((j) => {
      if (j && j.status === 'completed' && Array.isArray(j.routePath) && j.routePath.length > 2) {
        return {
          ...j,
          routePath: [j.routePath[0], j.routePath[j.routePath.length - 1]],
        };
      }
      return j;
    });
  }
  if (Array.isArray(db.notifications)) {
    db.notifications = db.notifications.slice(0, 20);
  }
  return db;
}

function getStaticDb() {
  try {
    const raw = localStorage.getItem(STATIC_STORE_KEY);
    if (raw) {
      memoryStaticDb = JSON.parse(raw);
      return memoryStaticDb;
    }
  } catch {}
  if (memoryStaticDb) return memoryStaticDb;

  const seed = {
    user: {
      id: 'usr_priya_demo',
      name: 'Priya Sharma',
      email: 'priya@sheguard.app',
      phone: '+91 9876543210',
      role: 'user',
    },
    contacts: [
      { id: 'cnt_mom', name: 'Mom', phone: '+91 98765 43210', priority: 'Primary', notifySms: true, notifyWhatsapp: true },
      { id: 'cnt_dad', name: 'Dad', phone: '+91 87654 32109', priority: 'Secondary', notifySms: true, notifyWhatsapp: true },
      { id: 'cnt_sis', name: 'Sister', phone: '+91 76543 21098', priority: 'Secondary', notifySms: false, notifyWhatsapp: true },
    ],
    settings: {
      deviationThresholdMeters: 100,
      persistentCount: 3,
      confirmationTimeoutSeconds: 30,
      autoWhatsappOnPathChange: true,
      sms: true,
      whatsapp: true,
      maxGpsAccuracyMeters: 80,
    },
    googleMapsApiKey: (() => {
      try {
        return localStorage.getItem('sheguard_static_gmaps_key') || '';
      } catch {
        return '';
      }
    })(),
    journeys: [],
    notifications: [
      {
        id: 'ntf_1',
        title: 'SANKET Route Guard Ready',
        message: 'SANKET is active with live WhatsApp & Mobile SIM SMS alerts.',
        read: false,
        createdAt: new Date().toISOString(),
      },
    ],
    lastOtp: '482910',
  };
  saveStaticDb(seed);
  return seed;
}

function saveStaticDb(db) {
  compactStaticDb(db);
  memoryStaticDb = db;
  if (safeSetItem(localStorage, STATIC_STORE_KEY, JSON.stringify(db))) {
    return;
  }
  // If browser storage quota is exceeded (e.g., shared origin quota), aggressively trim history and retry cleanly
  if (Array.isArray(db.journeys)) {
    db.journeys = db.journeys.slice(0, 3);
  }
  if (Array.isArray(db.notifications)) {
    db.notifications = db.notifications.slice(0, 5);
  }
  safeSetItem(localStorage, STATIC_STORE_KEY, JSON.stringify(db));
}

function toRad(d) {
  return (d * Math.PI) / 180;
}

function pointToSegMeters(p, a, b) {
  const R = 6371000;
  const ref = toRad((a.lat + b.lat + p.lat) / 3);
  const mLat = (Math.PI / 180) * R;
  const mLng = mLat * Math.cos(ref);
  const bx = (b.lng - a.lng) * mLng;
  const by = (b.lat - a.lat) * mLat;
  const px = (p.lng - a.lng) * mLng;
  const py = (p.lat - a.lat) * mLat;
  const lenSq = bx * bx + by * by;
  const t = lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  return Math.hypot(px - t * bx, py - t * by);
}

function minDistMeters(pt, path) {
  if (!Array.isArray(path) || path.length < 2) return 0;
  let best = Infinity;
  for (let i = 0; i < path.length - 1; i += 1) {
    const d = pointToSegMeters(pt, path[i], path[i + 1]);
    if (d < best) best = d;
  }
  return Math.round(best);
}

function buildWaAlert(reason, loc, contacts, rideInfo = {}) {
  const hasCoords = loc && typeof loc.lat === 'number' && typeof loc.lng === 'number';
  const latStr = hasCoords ? loc.lat.toFixed(6) : '';
  const lngStr = hasCoords ? loc.lng.toFixed(6) : '';
  const mapsUrl = hasCoords ? `https://www.google.com/maps?q=${latStr},${lngStr}` : 'Location pending';
  const coordsLine = hasCoords ? `\nLive GPS: ${latStr}, ${lngStr}` : '';
  const rideBits = [];
  if (rideInfo.rideProvider) rideBits.push(`Ride: ${rideInfo.rideProvider}`);
  if (rideInfo.vehicleNumber) rideBits.push(`Vehicle No: ${rideInfo.vehicleNumber}`);
  const rideLine = rideBits.length ? `\n${rideBits.join(' · ')}` : '';
  const routeLine = rideInfo.originLabel && rideInfo.destinationLabel
    ? `\nRoute: ${rideInfo.originLabel} -> ${rideInfo.destinationLabel}`
    : '';
  const body = `[SANKET] ${reason}${routeLine}${rideLine}${coordsLine}\nMap Link: ${mapsUrl}`;
  const validContacts = (contacts || []).filter((c) => c && (c.notifyWhatsapp !== false || c.notifySms !== false));
  const deliveries = [];
  validContacts.forEach((c) => {
    const rawDigits = String(c.phone || '').replace(/[^\d]/g, '');
    const waDigits = rawDigits.length === 10 ? `91${rawDigits}` : rawDigits;
    const smsPhone = String(c.phone || '').trim().startsWith('+')
      ? String(c.phone || '').trim().replace(/[^\d+]/g, '')
      : waDigits
      ? `+${waDigits}`
      : String(c.phone || '').trim();

    if (c.notifyWhatsapp !== false) {
      deliveries.push({
        contactName: c.name,
        phone: c.phone,
        channel: 'WhatsApp',
        status: 'simulated',
        whatsappUrl: waDigits ? `https://wa.me/${waDigits}?text=${encodeURIComponent(body)}` : null,
        note: 'Demo Mode: tap Open WhatsApp to send alert',
      });
    }
    if (c.notifySms !== false && rideInfo.includeSms !== false) {
      deliveries.push({
        contactName: c.name,
        phone: c.phone,
        channel: 'Mobile SIM SMS',
        status: 'simulated',
        smsUrl: smsPhone ? `sms:${smsPhone}?body=${encodeURIComponent(body)}` : null,
        note: 'Mobile SIM SMS: opens device SIM messaging with live GPS link',
      });
    }
  });
  return {
    id: `alert_${Date.now()}`,
    mode: 'demo',
    alertType: 'DEVIATION',
    reason,
    messageBody: body,
    timestamp: new Date().toISOString(),
    deliveries,
  };
}

async function handleStaticApi(path, options = {}) {
  const db = getStaticDb();
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const cleanPath = path.split('?')[0];

  if (cleanPath === '/api/config') {
    return {
      googleMaps: { configured: Boolean(db.googleMapsApiKey), apiKey: db.googleMapsApiKey || null },
      notifications: { configured: false, whatsappConfigured: false, whatsappCloud: false },
      monitoring: {
        deviationThresholdMeters: db.settings.deviationThresholdMeters,
        persistentDeviationCount: db.settings.persistentCount,
        maxGpsAccuracyMeters: db.settings.maxGpsAccuracyMeters,
      },
    };
  }

  if (cleanPath === '/api/config/google-maps' && method === 'POST') {
    db.googleMapsApiKey = String(body.apiKey || '').trim();
    safeSetItem(localStorage, 'sheguard_static_gmaps_key', db.googleMapsApiKey);
    saveStaticDb(db);
    return { ok: true, configured: true, apiKey: db.googleMapsApiKey };
  }

  if (cleanPath === '/api/config/whatsapp' && method === 'POST') {
    throw new Error('WhatsApp Cloud / Twilio server API requires running the Node.js backend (localhost:3000 or Netlify Functions). Use "Open WhatsApp" links on static GitHub Pages.');
  }

  if (cleanPath === '/api/auth/login' || cleanPath === '/api/auth/signup' || cleanPath === '/api/auth/otp-login') {
    if (body.name) db.user.name = body.name;
    if (body.phone) db.user.phone = body.phone;
    saveStaticDb(db);
    return { token: 'static_demo_token', user: db.user };
  }

  if (cleanPath === '/api/auth/me') return { user: db.user };

  if (cleanPath === '/api/auth/request-otp') {
    db.lastOtp = String(Math.floor(100000 + Math.random() * 900000));
    saveStaticDb(db);
    return { ok: true, demoOtp: db.lastOtp };
  }

  if (cleanPath === '/api/auth/reset-password') return { ok: true };

  if (cleanPath === '/api/contacts') {
    if (method === 'GET') return { contacts: db.contacts };
    if (method === 'POST') {
      const c = { id: `cnt_${Date.now()}`, ...body };
      db.contacts.push(c);
      saveStaticDb(db);
      return { contact: c, contacts: db.contacts };
    }
  }

  if (cleanPath.startsWith('/api/contacts/')) {
    const id = cleanPath.split('/').pop();
    if (method === 'PUT') {
      db.contacts = db.contacts.map((c) => (c.id === id ? { ...c, ...body } : c));
      saveStaticDb(db);
      return { contacts: db.contacts };
    }
    if (method === 'DELETE') {
      db.contacts = db.contacts.filter((c) => c.id !== id);
      saveStaticDb(db);
      return { ok: true, contacts: db.contacts };
    }
  }

  if (cleanPath === '/api/settings') {
    if (method === 'GET') return { settings: db.settings };
    if (method === 'PUT') {
      db.settings = { ...db.settings, ...body };
      db.journeys.forEach((j) => {
        if (j.status !== 'completed') {
          j.alertSettings = { ...db.settings };
        }
      });
      saveStaticDb(db);
      return { settings: db.settings };
    }
  }

  if (cleanPath === '/api/notifications') return { notifications: db.notifications };
  if (cleanPath === '/api/notifications/read') {
    db.notifications.forEach((n) => (n.read = true));
    saveStaticDb(db);
    return { ok: true };
  }
  if (cleanPath === '/api/notifications/whatsapp/test') {
    return { report: buildWaAlert('SANKET WhatsApp Test Alert', { lat: 12.9784, lng: 77.6408 }, db.contacts) };
  }

  if (cleanPath === '/api/journeys') {
    if (method === 'DELETE') {
      db.journeys = [];
      saveStaticDb(db);
      return { ok: true };
    }
    return { journeys: db.journeys };
  }

  if (cleanPath === '/api/journeys/start' && method === 'POST') {
    const session = {
      id: `jrn_${Date.now()}`,
      userId: db.user.id,
      userName: db.user.name,
      origin: body.origin,
      destination: body.destination,
      routePath: body.routePath,
      etaText: body.etaText || '18 min',
      distanceText: body.distanceText || '5.2 km',
      status: 'on_track',
      startedAt: new Date().toISOString(),
      lastLocation: body.origin,
      distanceFromRouteMeters: 0,
      consecutiveDeviations: 0,
      autoWhatsappDispatched: false,
      rideProvider: body.rideProvider ? String(body.rideProvider).trim() : null,
      vehicleNumber: body.vehicleNumber ? String(body.vehicleNumber).trim().toUpperCase() : null,
      alertSettings: { ...db.settings },
      contacts: db.contacts,
    };
    db.journeys.unshift(session);
    const startDispatch = body.notifyContactsOnStart
      ? buildWaAlert(
          `Started trip (${body.origin?.label || 'Origin'} -> ${body.destination?.label || 'Destination'})`,
          body.origin,
          db.contacts,
          {
            rideProvider: session.rideProvider,
            vehicleNumber: session.vehicleNumber,
            originLabel: body.origin?.label,
            destinationLabel: body.destination?.label,
          }
        )
      : null;
    saveStaticDb(db);
    return { journey: session, startDispatch };
  }

  const locMatch = cleanPath.match(/^\/api\/journeys\/([^/]+)\/location$/);
  if (locMatch && method === 'POST') {
    const j = db.journeys.find((x) => x.id === locMatch[1]);
    if (!j) throw new Error('Journey not found');
    const dist = minDistMeters({ lat: body.lat, lng: body.lng }, j.routePath);
    j.lastLocation = { lat: body.lat, lng: body.lng, timestamp: new Date().toISOString() };
    j.distanceFromRouteMeters = dist;
    const threshold = j.alertSettings?.deviationThresholdMeters || 100;
    const reqCount = j.alertSettings?.persistentCount || 3;
    let autoWhatsappAlert = null;
    let requiresConfirmation = false;

    if (dist > threshold) {
      j.consecutiveDeviations = (j.consecutiveDeviations || 0) + 1;
      if (j.consecutiveDeviations >= reqCount) {
        j.status = 'awaiting_confirmation';
        requiresConfirmation = true;
        if (!j.autoWhatsappDispatched && j.alertSettings?.autoWhatsappOnPathChange !== false) {
          autoWhatsappAlert = buildWaAlert(`Path changed (${dist}m off route)`, j.lastLocation, db.contacts, {
            rideProvider: j.rideProvider,
            vehicleNumber: j.vehicleNumber,
            originLabel: j.origin?.label,
            destinationLabel: j.destination?.label,
            includeSms: j.alertSettings?.sms !== false,
          });
          j.autoWhatsappDispatched = true;
          db.notifications.unshift({
            id: `ntf_${Date.now()}`,
            title: 'Auto WhatsApp Alert (>100m)',
            message: `Path shifted ${dist}m off planned route.`,
            read: false,
          });
        }
      } else {
        j.status = 'deviation_detected';
      }
    } else {
      j.consecutiveDeviations = 0;
      j.autoWhatsappDispatched = false;
      j.status = 'on_track';
    }
    saveStaticDb(db);
    return {
      journeyId: j.id,
      status: j.status,
      distanceFromRouteMeters: dist,
      consecutiveDeviations: j.consecutiveDeviations,
      persistentCountRequired: reqCount,
      requiresConfirmation,
      autoWhatsappAlert,
      lastLocation: j.lastLocation,
    };
  }

  const confMatch = cleanPath.match(/^\/api\/journeys\/([^/]+)\/confirm-deviation$/);
  if (confMatch && method === 'POST') {
    const j = db.journeys.find((x) => x.id === confMatch[1]);
    if (!j) throw new Error('Journey not found');
    if (body.action === 'safe') {
      j.status = 'on_track';
      j.consecutiveDeviations = 0;
      j.autoWhatsappDispatched = false;
      if (j.lastLocation && j.destination) j.routePath = [j.lastLocation, j.destination];
      j.distanceFromRouteMeters = 0;
      saveStaticDb(db);
      return { journey: j };
    }
    j.status = 'alert_sent';
    saveStaticDb(db);
    return {
      journey: j,
      alert: buildWaAlert('Emergency deviation alert', j.lastLocation, db.contacts, {
        rideProvider: j.rideProvider,
        vehicleNumber: j.vehicleNumber,
        originLabel: j.origin?.label,
        destinationLabel: j.destination?.label,
        includeSms: j.alertSettings?.sms !== false,
      }),
    };
  }

  const vehMatch = cleanPath.match(/^\/api\/journeys\/([^/]+)\/vehicle$/);
  if (vehMatch && method === 'POST') {
    const j = db.journeys.find((x) => x.id === vehMatch[1]);
    if (!j) throw new Error('Journey not found');
    if (body.rideProvider) j.rideProvider = String(body.rideProvider).trim();
    if (typeof body.vehicleNumber === 'string') {
      j.vehicleNumber = body.vehicleNumber.trim().toUpperCase();
    }
    saveStaticDb(db);
    return { journey: j };
  }

  const stopMatch = cleanPath.match(/^\/api\/journeys\/([^/]+)\/stop$/);
  if (stopMatch && method === 'POST') {
    const j = db.journeys.find((x) => x.id === stopMatch[1]);
    if (j) j.status = 'completed';
    saveStaticDb(db);
    return { journey: j };
  }

  const delJourneyMatch = cleanPath.match(/^\/api\/journeys\/([^/]+)$/);
  if (delJourneyMatch && method === 'DELETE') {
    db.journeys = db.journeys.filter((x) => x.id !== delJourneyMatch[1]);
    saveStaticDb(db);
    return { ok: true, id: delJourneyMatch[1] };
  }

  if (cleanPath === '/api/alerts/sos' && method === 'POST') {
    const active = db.journeys.find((x) => x.id === body.journeyId) || db.journeys.find((x) => x.status !== 'completed');
    const alert = buildWaAlert('Manual Emergency SOS Triggered', body.location, db.contacts, {
      rideProvider: body.rideProvider || active?.rideProvider,
      vehicleNumber: body.vehicleNumber || active?.vehicleNumber,
      originLabel: active?.origin?.label,
      destinationLabel: active?.destination?.label,
      includeSms: db.settings.sms !== false,
    });
    db.notifications.unshift({
      id: `ntf_${Date.now()}`,
      title: 'EMERGENCY SOS TRIGGERED',
      message: 'WhatsApp alert links generated for trusted contacts.',
      read: false,
    });
    saveStaticDb(db);
    return { alert };
  }

  return {};
}

export async function apiRequest(path, options = {}) {
  const isGithubPages = window.location.hostname.endsWith('github.io');
  if (isGithubPages) {
    return handleStaticApi(path, options);
  }

  const token = getSavedToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(path, { ...options, headers });
    const contentType = res.headers.get('content-type') || '';
    if ((res.status === 404 || res.status === 405) && !contentType.includes('application/json')) {
      return handleStaticApi(path, options);
    }
    if (!contentType.includes('application/json')) {
      return handleStaticApi(path, options);
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  } catch (err) {
    if (err.name === 'TypeError') {
      return handleStaticApi(path, options);
    }
    throw err;
  }
}
