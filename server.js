require('dotenv').config();

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { minDistanceToRouteMeters, computeRouteProgress } = require('./lib/geo');
const {
  getMessagingCapabilities,
  sendEmergencyNotifications,
} = require('./lib/notifications');
const { createRateLimiter } = require('./lib/rateLimit');
const { attachWebSocketServer } = require('./lib/wsServer');
const {
  usersById,
  userIdByPairingCode,
  sanitizeUser,
  registerUser,
  authenticateUser,
  requestOtp,
  verifyOtpCode,
  resetPasswordWithOtp,
  updateUserProfile,
  changeUserPassword,
  deleteUserAccount,
  getUserFromAuthHeader,
} = require('./lib/auth');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const DEVIATION_THRESHOLD_METERS = Number(process.env.DEVIATION_THRESHOLD_METERS) || 100;
const PERSISTENT_DEVIATION_COUNT = Number(process.env.PERSISTENT_DEVIATION_COUNT) || 3;
const MAX_GPS_ACCURACY_METERS = Number(process.env.MAX_GPS_ACCURACY_METERS) || 80;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Security & Rate Limiting
const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  message: 'Too many authentication attempts. Please wait a minute.',
});
const apiLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 300,
  message: 'API rate limit exceeded. Please try again shortly.',
});

app.use('/api/auth', authLimiter);
app.use('/api', apiLimiter);
app.use(express.static(path.join(__dirname, 'public')));

// In-memory operational stores
const journeys = new Map();
const alertHistory = [];
const notificationsFeed = [];
const contactInquiries = [];

let wsHub = { broadcastEvent: () => {}, getClientCount: () => 0 };

function seedDemoData() {
  if (journeys.size > 0) return;

  const past1 = {
    id: 'jrn_hist_1',
    userId: 'usr_priya_demo',
    userName: 'Priya Sharma',
    origin: { label: 'Indiranagar Metro Station, Bengaluru', lat: 12.9784, lng: 77.6408 },
    destination: { label: 'MG Road Boulevard, Bengaluru', lat: 12.9756, lng: 77.6066 },
    routePath: [
      { lat: 12.9784, lng: 77.6408 },
      { lat: 12.9772, lng: 77.624 },
      { lat: 12.9756, lng: 77.6066 },
    ],
    routeLabel: 'Main Corridor · Well-Lit Avenue',
    contacts: [{ name: 'Meera Sharma (Mom)', phone: '+91 9876543210', priority: 'Primary' }],
    alertSettings: {
      sms: true,
      whatsapp: true,
      push: true,
      autoAlertOnTimeout: true,
      deviationThresholdMeters: 100,
      persistentCount: 3,
      confirmationTimeoutSeconds: 30,
      maxGpsAccuracyMeters: 80,
    },
    etaText: '18 min',
    distanceText: '4.6 km',
    status: 'completed',
    startedAt: new Date(Date.now() - 1000 * 60 * 60 * 18).toISOString(),
    stoppedAt: new Date(Date.now() - 1000 * 60 * 60 * 17.6).toISOString(),
    lastLocation: {
      lat: 12.9756,
      lng: 77.6066,
      accuracy: 12,
      address: 'MG Road Boulevard, Bengaluru',
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 17.6).toISOString(),
    },
    distanceFromRouteMeters: 4,
    progressPercent: 100,
    consecutiveDeviations: 0,
    requiresConfirmation: false,
    autoWhatsappDispatchedForCurrentDeviation: false,
    deviationAcknowledgedUntil: 0,
    alertsSent: [],
    shareWithGuardians: true,
    source: 'web',
  };

  const past2 = {
    id: 'jrn_hist_2',
    userId: 'usr_priya_demo',
    userName: 'Priya Sharma',
    origin: { label: 'Koramangala 4th Block, Bengaluru', lat: 12.9352, lng: 77.6245 },
    destination: { label: 'HSR Layout Sector 2, Bengaluru', lat: 12.9121, lng: 77.6446 },
    routePath: [
      { lat: 12.9352, lng: 77.6245 },
      { lat: 12.9235, lng: 77.6345 },
      { lat: 12.9121, lng: 77.6446 },
    ],
    routeLabel: 'Outer Ring Safe Route',
    contacts: [{ name: 'Meera Sharma (Mom)', phone: '+91 9876543210', priority: 'Primary' }],
    alertSettings: {
      sms: true,
      whatsapp: true,
      push: true,
      autoAlertOnTimeout: true,
      deviationThresholdMeters: 100,
      persistentCount: 3,
      confirmationTimeoutSeconds: 30,
      maxGpsAccuracyMeters: 80,
    },
    etaText: '14 min',
    distanceText: '3.4 km',
    status: 'completed',
    startedAt: new Date(Date.now() - 1000 * 60 * 60 * 44).toISOString(),
    stoppedAt: new Date(Date.now() - 1000 * 60 * 60 * 43.7).toISOString(),
    lastLocation: {
      lat: 12.9121,
      lng: 77.6446,
      accuracy: 10,
      address: 'HSR Layout Sector 2, Bengaluru',
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 43.7).toISOString(),
    },
    distanceFromRouteMeters: 8,
    progressPercent: 100,
    consecutiveDeviations: 0,
    requiresConfirmation: false,
    autoWhatsappDispatchedForCurrentDeviation: false,
    deviationAcknowledgedUntil: 0,
    alertsSent: [],
    shareWithGuardians: true,
    source: 'android',
  };

  journeys.set(past1.id, past1);
  journeys.set(past2.id, past2);

  notificationsFeed.push(
    {
      id: 'ntf_seed_1',
      userId: 'usr_priya_demo',
      category: 'journey_completed',
      title: 'Journey Completed Safely',
      message: 'Reached MG Road Boulevard safely. Guardian Meera Sharma notified.',
      channel: 'WhatsApp · Push',
      deliveryStatus: 'delivered',
      relatedJourney: 'Indiranagar Metro Station -> MG Road Boulevard',
      journeyId: past1.id,
      read: false,
      createdAt: past1.stoppedAt,
    },
    {
      id: 'ntf_seed_2',
      userId: 'usr_priya_demo',
      category: 'journey_started',
      title: 'Journey Started',
      message: 'Live route protection initialized with 2 verified contacts.',
      channel: 'SMS · Push',
      deliveryStatus: 'delivered',
      relatedJourney: 'Indiranagar Metro Station -> MG Road Boulevard',
      journeyId: past1.id,
      read: true,
      createdAt: past1.startedAt,
    }
  );
}

seedDemoData();

function getFirebaseConfig() {
  const apiKey = process.env.FIREBASE_API_KEY || '';
  const authDomain = process.env.FIREBASE_AUTH_DOMAIN || '';
  const projectId = process.env.FIREBASE_PROJECT_ID || '';
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET || '';
  const messagingSenderId = process.env.FIREBASE_MESSAGING_SENDER_ID || '';
  const appId = process.env.FIREBASE_APP_ID || '';

  const configured = Boolean(apiKey && authDomain && projectId && appId);
  return {
    configured,
    config: configured
      ? { apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId }
      : null,
  };
}

function recordAlert(alertReport) {
  alertHistory.unshift(alertReport);
  if (alertHistory.length > 80) {
    alertHistory.length = 80;
  }
}

function pushNotification({
  userId,
  category = 'journey_started',
  title,
  message,
  channel = 'System',
  deliveryStatus = 'delivered',
  relatedJourney = '',
  journeyId = null,
}) {
  const item = {
    id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId: userId || 'usr_priya_demo',
    category,
    title,
    message,
    channel,
    deliveryStatus,
    relatedJourney,
    journeyId,
    read: false,
    createdAt: new Date().toISOString(),
  };
  notificationsFeed.unshift(item);
  if (notificationsFeed.length > 150) {
    notificationsFeed.length = 150;
  }
  return item;
}

function resolveSessionUser(req) {
  const tokenUser = getUserFromAuthHeader(req.headers.authorization);
  if (tokenUser) return tokenUser;
  const fallbackId = req.headers['x-user-id'] || req.query.userId || req.body?.userId;
  if (fallbackId && usersById.has(fallbackId)) {
    return usersById.get(fallbackId);
  }
  return null;
}

function requireAuth(req, res, next) {
  const user = resolveSessionUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  req.authUser = user;
  return next();
}

function listJourneysForUser(userId) {
  const list = [];
  for (const j of journeys.values()) {
    if (!userId || j.userId === userId) {
      list.push(j);
    }
  }
  return list.sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
}

function isGuardianAuthorizedForWard(guardian, ward) {
  if (!guardian || !ward) return false;
  if (!ward.privacy?.liveSharingEnabled || !ward.privacy?.shareWithGuardians) return false;
  const authorizedList = ward.privacy?.authorizedGuardianIds || [];
  if (authorizedList.length > 0) {
    return authorizedList.includes(guardian.id);
  }
  return (guardian.linkedWardIds || []).includes(ward.id);
}

// ==========================================
// SYSTEM & CONFIG ENDPOINTS
// ==========================================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'SHEGUARD Route Monitor & Safety Platform',
    wsClients: wsHub.getClientCount(),
    timestamp: new Date().toISOString(),
  });
});

function getLocalNetworkUrls(port = PORT) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const iface of Object.values(nets)) {
    for (const addr of iface || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        urls.push(`http://${addr.address}:${port}`);
      }
    }
  }
  return urls;
}

app.get('/api/config', (_req, res) => {
  const firebase = getFirebaseConfig();
  const googleMapsApiKey = process.env.GOOGLE_MAPS_API_KEY || '';
  const messaging = getMessagingCapabilities();

  res.json({
    googleMaps: {
      configured: Boolean(googleMapsApiKey),
      apiKey: googleMapsApiKey || null,
    },
    firebase,
    notifications: messaging,
    monitoring: {
      deviationThresholdMeters: DEVIATION_THRESHOLD_METERS,
      persistentDeviationCount: PERSISTENT_DEVIATION_COUNT,
      maxGpsAccuracyMeters: MAX_GPS_ACCURACY_METERS,
    },
    access: {
      localUrl: `http://localhost:${PORT}`,
      networkUrls: getLocalNetworkUrls(PORT),
    },
  });
});

function upsertEnvKeys(entries) {
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined) {
      process.env[k] = String(v);
    }
  }
  try {
    const envPath = path.join(__dirname, '.env');
    let content = fs.existsSync(envPath)
      ? fs.readFileSync(envPath, 'utf8')
      : fs.readFileSync(path.join(__dirname, '.env.example'), 'utf8');

    for (const [k, v] of Object.entries(entries)) {
      if (v === undefined) continue;
      const lineRegex = new RegExp(`^${k}=.*$`, 'm');
      if (lineRegex.test(content)) {
        content = content.replace(lineRegex, `${k}=${v}`);
      } else {
        content += `\n${k}=${v}\n`;
      }
    }
    fs.writeFileSync(envPath, content, 'utf8');
  } catch {
    // Keep runtime keys active
  }
}

app.post('/api/config/google-maps', (req, res) => {
  const { apiKey } = req.body || {};
  const trimmed = String(apiKey || '').trim();
  if (!trimmed) {
    return res.status(400).json({ error: 'A valid Google Maps API key is required.' });
  }
  upsertEnvKeys({ GOOGLE_MAPS_API_KEY: trimmed });
  return res.json({ ok: true, configured: true, apiKey: trimmed });
});

app.post('/api/config/whatsapp', (req, res) => {
  const {
    provider = 'cloud',
    whatsappCloudToken,
    whatsappPhoneNumberId,
    twilioSid,
    twilioAuthToken,
    twilioWhatsappFrom,
  } = req.body || {};

  if (provider === 'cloud') {
    const token = String(whatsappCloudToken || '').trim();
    const phoneId = String(whatsappPhoneNumberId || '').trim();
    if (!token || !phoneId) {
      return res.status(400).json({
        error: 'WhatsApp Cloud API Access Token and Phone Number ID are required.',
      });
    }
    upsertEnvKeys({
      WHATSAPP_CLOUD_TOKEN: token,
      WHATSAPP_PHONE_NUMBER_ID: phoneId,
    });
  } else if (provider === 'twilio') {
    const sid = String(twilioSid || '').trim();
    const auth = String(twilioAuthToken || '').trim();
    const from = String(twilioWhatsappFrom || '').trim();
    if (!sid || !auth || !from) {
      return res.status(400).json({
        error: 'Twilio Account SID, Auth Token, and WhatsApp From number are required.',
      });
    }
    upsertEnvKeys({
      TWILIO_ACCOUNT_SID: sid,
      TWILIO_AUTH_TOKEN: auth,
      TWILIO_WHATSAPP_FROM: from.startsWith('whatsapp:') ? from : `whatsapp:${from}`,
    });
  } else {
    return res.status(400).json({ error: 'Invalid provider. Use "cloud" or "twilio".' });
  }

  return res.json({ ok: true, notifications: getMessagingCapabilities() });
});

app.post('/api/notifications/whatsapp/test', async (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const { phone, contactName } = req.body || {};
  const fallbackContact = user?.contacts?.[0];
  const targetPhone = String(phone || fallbackContact?.phone || '').trim();
  if (!targetPhone) {
    return res.status(400).json({ error: 'Enter a recipient phone number or add a contact first.' });
  }

  const report = await sendEmergencyNotifications({
    alertType: 'JOURNEY_START',
    userName: user?.name || 'SHEGUARD User',
    reason: 'SHEGUARD WhatsApp API Test Alert — Connection verified!',
    location: { lat: 12.9784, lng: 77.6408, address: 'Indiranagar, Bengaluru' },
    contacts: [
      {
        name: contactName || fallbackContact?.name || 'Test Recipient',
        phone: targetPhone,
        notifySms: false,
        notifyWhatsapp: true,
      },
    ],
    channels: { sms: false, whatsapp: true, push: false },
  });
  recordAlert(report);
  return res.json({ report });
});

// ==========================================
// AUTHENTICATION, PROFILE & OTP ENDPOINTS
// ==========================================

app.post('/api/auth/signup', (req, res) => {
  try {
    const { name, email, phone, password, role } = req.body || {};
    const result = registerUser({ name, email, phone, password, role });
    pushNotification({
      userId: result.user.id,
      category: 'journey_started',
      title: 'Welcome to SHEGUARD',
      message:
        result.user.role === 'parent'
          ? 'Guardian account created. Link a traveler using their pairing code.'
          : `Traveler account created. Your Guardian Pairing Code is ${result.user.pairingCode}.`,
      channel: 'System',
      deliveryStatus: 'delivered',
    });
    return res.status(201).json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { email, identifier, password } = req.body || {};
    const result = authenticateUser({ email, identifier, password });
    return res.json(result);
  } catch (err) {
    return res.status(401).json({ error: err.message });
  }
});

app.post('/api/auth/otp-login', (req, res) => {
  try {
    const { identifier, code } = req.body || {};
    verifyOtpCode(identifier, code);
    const { signToken } = require('./lib/auth');
    const priya = usersById.get('usr_priya_demo');
    const clean = String(identifier || '').trim().toLowerCase();
    let targetUser = null;
    for (const u of usersById.values()) {
      if (u.email === clean || (u.phone && u.phone.replace(/\D/g, '').slice(-10) === clean.replace(/\D/g, '').slice(-10))) {
        targetUser = u;
        break;
      }
    }
    targetUser = targetUser || priya;
    const token = signToken({ sub: targetUser.id, role: targetUser.role, email: targetUser.email });
    return res.json({ user: sanitizeUser(targetUser), token });
  } catch (err) {
    return res.status(401).json({ error: err.message });
  }
});

app.post('/api/auth/request-otp', (req, res) => {
  try {
    const { identifier, purpose } = req.body || {};
    const otpInfo = requestOtp(identifier, purpose || 'verification');
    return res.json({
      ok: true,
      message: '6-digit verification code generated.',
      ...otpInfo,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/verify-otp', (req, res) => {
  try {
    const { identifier, code } = req.body || {};
    const result = verifyOtpCode(identifier, code);
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/reset-password', (req, res) => {
  try {
    const { identifier, code, newPassword } = req.body || {};
    const result = resetPasswordWithOtp(identifier, code, newPassword);
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  return res.json({ user: sanitizeUser(req.authUser) });
});

app.put('/api/profile', requireAuth, (req, res) => {
  try {
    const updated = updateUserProfile(req.authUser, req.body || {});
    return res.json({ user: updated });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/profile/password', requireAuth, (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    changeUserPassword(req.authUser, currentPassword, newPassword);
    return res.json({ ok: true, message: 'Password updated securely.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

// ==========================================
// TRUSTED CONTACTS & PRIVACY ENDPOINTS
// ==========================================

app.get('/api/contacts', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  return res.json({ contacts: user?.contacts || [] });
});

app.post('/api/contacts', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const { name, phone, relation, priority, notifySms, notifyWhatsapp, notifyOnJourney, consentGranted } =
    req.body || {};
  if (!name || !phone) {
    return res.status(400).json({ error: 'Contact name and phone are required.' });
  }
  const contact = {
    id: `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    name: String(name).trim(),
    phone: String(phone).trim(),
    relation: String(relation || 'Trusted Contact').trim(),
    priority: priority === 'Primary' ? 'Primary' : 'Secondary',
    notifySms: notifySms !== false,
    notifyWhatsapp: notifyWhatsapp !== false,
    notifyOnJourney: notifyOnJourney !== false,
    consentGranted: consentGranted !== false,
    verified: false,
  };
  user.contacts.push(contact);
  return res.status(201).json({ contact, contacts: user.contacts });
});

app.put('/api/contacts/:id', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const idx = user.contacts.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Contact not found.' });
  }
  const updates = req.body || {};
  user.contacts[idx] = { ...user.contacts[idx], ...updates, id: req.params.id };
  return res.json({ contact: user.contacts[idx], contacts: user.contacts });
});

app.post('/api/contacts/:id/verify', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const idx = user.contacts.findIndex((c) => c.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Contact not found.' });
  }
  user.contacts[idx].verified = true;
  user.contacts[idx].consentGranted = true;
  user.contacts[idx].verifiedAt = new Date().toISOString();
  return res.json({ contact: user.contacts[idx], contacts: user.contacts });
});

app.delete('/api/contacts/:id', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const before = user.contacts.length;
  user.contacts = user.contacts.filter((c) => c.id !== req.params.id);
  if (user.contacts.length === before) {
    return res.status(404).json({ error: 'Contact not found.' });
  }
  return res.json({ ok: true, contacts: user.contacts });
});

app.get('/api/settings', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  return res.json({ settings: user.settings, privacy: user.privacy });
});

app.put('/api/settings', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  user.settings = { ...user.settings, ...(req.body || {}) };
  return res.json({ settings: user.settings });
});

app.get('/api/privacy', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const authorizedGuardians = (user.privacy?.authorizedGuardianIds || [])
    .map((id) => usersById.get(id))
    .filter(Boolean)
    .map((g) => ({ id: g.id, name: g.name, email: g.email }));
  return res.json({ privacy: user.privacy, authorizedGuardians });
});

app.put('/api/privacy', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const updates = req.body || {};
  user.privacy = {
    ...user.privacy,
    liveSharingEnabled:
      typeof updates.liveSharingEnabled === 'boolean'
        ? updates.liveSharingEnabled
        : user.privacy.liveSharingEnabled,
    shareWithGuardians:
      typeof updates.shareWithGuardians === 'boolean'
        ? updates.shareWithGuardians
        : user.privacy.shareWithGuardians,
    sharingDurationMinutes:
      Number(updates.sharingDurationMinutes) || user.privacy.sharingDurationMinutes,
    autoStopOnArrival:
      typeof updates.autoStopOnArrival === 'boolean'
        ? updates.autoStopOnArrival
        : user.privacy.autoStopOnArrival,
  };
  wsHub.broadcastEvent({ type: 'privacy_updated', userId: user.id, privacy: user.privacy });
  return res.json({ privacy: user.privacy });
});

app.post('/api/privacy/revoke-guardian', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const { guardianId } = req.body || {};
  if (!guardianId) {
    return res.status(400).json({ error: 'guardianId is required.' });
  }
  user.privacy.authorizedGuardianIds = (user.privacy.authorizedGuardianIds || []).filter(
    (id) => id !== guardianId
  );
  const g = usersById.get(guardianId);
  if (g) {
    g.linkedWardIds = (g.linkedWardIds || []).filter((id) => id !== user.id);
  }
  return res.json({ ok: true, privacy: user.privacy });
});

app.delete('/api/privacy/history', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  for (const [jId, j] of journeys.entries()) {
    if (j.userId === user.id && j.status === 'completed') {
      journeys.delete(jId);
    }
  }
  for (let i = notificationsFeed.length - 1; i >= 0; i -= 1) {
    if (notificationsFeed[i].userId === user.id) {
      notificationsFeed.splice(i, 1);
    }
  }
  return res.json({ ok: true, message: 'Completed journey & location logs deleted.' });
});

app.delete('/api/privacy/account', requireAuth, (req, res) => {
  const userId = req.authUser.id;
  for (const [jId, j] of journeys.entries()) {
    if (j.userId === userId) journeys.delete(jId);
  }
  deleteUserAccount(userId);
  return res.json({ ok: true, message: 'Account and associated journey data permanently deleted.' });
});

// ==========================================
// JOURNEY & ROUTE DEVIATION MONITORING
// ==========================================

app.get('/api/journeys', (req, res) => {
  const user = resolveSessionUser(req);
  const userId = req.query.userId || user?.id || null;
  const list = listJourneysForUser(userId);
  return res.json({ journeys: list });
});

app.delete('/api/journeys', (req, res) => {
  const user = resolveSessionUser(req);
  const userId = req.query.userId || user?.id || null;
  for (const [jId, j] of journeys.entries()) {
    if (!userId || j.userId === userId) {
      journeys.delete(jId);
    }
  }
  return res.json({ ok: true });
});

app.post('/api/journeys/start', async (req, res) => {
  const {
    journeyId,
    userId,
    userName,
    origin,
    destination,
    routePath,
    routeLabel,
    contacts,
    alertSettings,
    etaText,
    distanceText,
    notifyContactsOnStart,
    shareWithGuardians,
    source,
    rideProvider,
    vehicleNumber,
  } = req.body || {};

  if (!origin || !destination || !Array.isArray(routePath) || routePath.length < 2) {
    return res.status(400).json({
      error: 'origin, destination, and a planned routePath with at least 2 points are required.',
    });
  }

  const resolvedUser = resolveSessionUser(req);
  const effectiveUserId = userId || resolvedUser?.id || 'demo-user';
  const effectiveUserName = userName || resolvedUser?.name || 'SANKET User';
  const effectiveContacts = Array.isArray(contacts)
    ? contacts
    : (resolvedUser?.contacts || []).filter((c) => c.consentGranted !== false);

  const id = journeyId || `jrn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const initialLoc =
    typeof origin.lat === 'number' && typeof origin.lng === 'number'
      ? {
          lat: origin.lat,
          lng: origin.lng,
          accuracy: 12,
          address: origin.label || '',
          timestamp: new Date().toISOString(),
        }
      : null;

  const progress = initialLoc
    ? computeRouteProgress(initialLoc, routePath)
    : { progressPercent: 0, totalMeters: 0, coveredMeters: 0, remainingMeters: 0 };

  const userSettings = resolvedUser?.settings || {};
  const userPrivacy = resolvedUser?.privacy || {};
  const durationMinutes = Number(userPrivacy.sharingDurationMinutes) || 120;

  const session = {
    id,
    userId: effectiveUserId,
    userName: effectiveUserName,
    origin,
    destination,
    routePath,
    routeLabel: routeLabel || 'Primary Planned Route',
    contacts: effectiveContacts,
    alertSettings: {
      sms: alertSettings?.sms ?? userSettings.sms ?? true,
      whatsapp: alertSettings?.whatsapp ?? userSettings.whatsapp ?? true,
      autoWhatsappOnPathChange:
        alertSettings?.autoWhatsappOnPathChange ?? userSettings.autoWhatsappOnPathChange ?? true,
      push: alertSettings?.push ?? userSettings.push ?? true,
      autoAlertOnTimeout: alertSettings?.autoAlertOnTimeout ?? true,
      deviationThresholdMeters:
        Number(alertSettings?.deviationThresholdMeters) ||
        Number(userSettings.deviationThresholdMeters) ||
        DEVIATION_THRESHOLD_METERS,
      persistentCount:
        Number(alertSettings?.persistentCount) ||
        Number(userSettings.persistentCount) ||
        PERSISTENT_DEVIATION_COUNT,
      confirmationTimeoutSeconds:
        Number(alertSettings?.confirmationTimeoutSeconds) ||
        Number(userSettings.confirmationTimeoutSeconds) ||
        30,
      maxGpsAccuracyMeters:
        Number(alertSettings?.maxGpsAccuracyMeters) ||
        Number(userSettings.maxGpsAccuracyMeters) ||
        MAX_GPS_ACCURACY_METERS,
    },
    etaText: etaText || '',
    distanceText: distanceText || '',
    status: 'on_track',
    startedAt: new Date().toISOString(),
    sharingExpiresAt: new Date(Date.now() + durationMinutes * 60_000).toISOString(),
    stoppedAt: null,
    lastLocation: initialLoc,
    distanceFromRouteMeters: 0,
    progressPercent: progress.progressPercent,
    totalMeters: progress.totalMeters,
    remainingMeters: progress.remainingMeters,
    consecutiveDeviations: 0,
    requiresConfirmation: false,
    autoWhatsappDispatchedForCurrentDeviation: false,
    deviationAcknowledgedUntil: 0,
    alertsSent: [],
    shareWithGuardians: shareWithGuardians !== false && userPrivacy.liveSharingEnabled !== false,
    source: source || 'web',
    rideProvider: rideProvider ? String(rideProvider).trim() : null,
    vehicleNumber: vehicleNumber ? String(vehicleNumber).trim().toUpperCase() : null,
  };

  journeys.set(id, session);

  const journeyContacts = effectiveContacts.filter((c) => c.notifyOnJourney !== false);
  let startDispatch = null;
  if (notifyContactsOnStart && journeyContacts.length > 0) {
    startDispatch = await sendEmergencyNotifications({
      alertType: 'JOURNEY_START',
      userName: effectiveUserName,
      reason: `Live journey monitoring started (${origin.label || 'Origin'} -> ${destination.label || 'Destination'})`,
      location: initialLoc,
      originLabel: origin.label,
      destinationLabel: destination.label,
      contacts: journeyContacts,
      channels: session.alertSettings,
    });
    session.alertsSent.push(startDispatch);
    recordAlert(startDispatch);
  }

  pushNotification({
    userId: effectiveUserId,
    category: 'journey_started',
    title: 'Journey Started',
    message: `Route tracking started from ${origin.label || 'Origin'} to ${destination.label || 'Destination'}.`,
    channel: notifyContactsOnStart ? 'SMS · WhatsApp · Live GPS' : 'Live GPS',
    deliveryStatus: startDispatch ? startDispatch.mode : 'active',
    relatedJourney: `${origin.label || 'Origin'} -> ${destination.label || 'Destination'}`,
    journeyId: id,
  });

  wsHub.broadcastEvent({ type: 'journey_started', journey: session });

  return res.status(201).json({ journey: session, startDispatch });
});

app.get('/api/journeys/:id', (req, res) => {
  const session = journeys.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Journey session not found.' });
  }
  return res.json({ journey: session });
});

app.get('/api/journeys/:id/location', (req, res) => {
  const session = journeys.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Journey session not found.' });
  }
  const requester = resolveSessionUser(req);
  if (requester && requester.role === 'parent') {
    const ward = usersById.get(session.userId);
    if (!isGuardianAuthorizedForWard(requester, ward) || !session.shareWithGuardians) {
      return res.status(403).json({ error: 'Location sharing is disabled or not authorized for this guardian.' });
    }
  }
  return res.json({
    journeyId: session.id,
    status: session.status,
    lastLocation: session.lastLocation,
    distanceFromRouteMeters: session.distanceFromRouteMeters,
    progressPercent: session.progressPercent,
    etaText: session.etaText,
  });
});

app.post('/api/journeys/:id/location', async (req, res) => {
  const session = journeys.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Journey session not found.' });
  }
  if (session.status === 'completed') {
    return res.status(400).json({ error: 'Journey has already been stopped.' });
  }

  const { lat, lng, accuracy, address, timestamp, contacts, source, locationUnavailable } =
    req.body || {};

  if (locationUnavailable) {
    pushNotification({
      userId: session.userId,
      category: 'location_unavailable',
      title: 'Location Temporarily Unavailable',
      message: 'GPS signal lost or permission revoked during active journey.',
      channel: 'System',
      deliveryStatus: 'warning',
      relatedJourney: `${session.origin?.label || 'Origin'} -> ${session.destination?.label || 'Destination'}`,
      journeyId: session.id,
    });
    return res.json({ journeyId: session.id, status: session.status, locationUnavailable: true });
  }

  if (typeof lat !== 'number' || typeof lng !== 'number' || Number.isNaN(lat) || Number.isNaN(lng)) {
    return res.status(400).json({ error: 'Numeric lat and lng are required.' });
  }

  if (Array.isArray(contacts)) {
    session.contacts = contacts;
  }

  const numericAccuracy = typeof accuracy === 'number' ? Math.round(accuracy) : null;
  const maxAccuracy = session.alertSettings.maxGpsAccuracyMeters || MAX_GPS_ACCURACY_METERS;

  const point = {
    lat,
    lng,
    accuracy: numericAccuracy,
    address: address || '',
    timestamp: timestamp || new Date().toISOString(),
    source: source || session.source || 'web',
  };

  // Ignore low-accuracy GPS spikes so temporary GPS errors do not cause false deviation alerts
  if (numericAccuracy !== null && numericAccuracy > maxAccuracy) {
    session.lastLocation = point;
    return res.json({
      journeyId: session.id,
      status: session.status,
      ignoredLowAccuracy: true,
      gpsAccuracyMeters: numericAccuracy,
      maxGpsAccuracyMeters: maxAccuracy,
      distanceFromRouteMeters: session.distanceFromRouteMeters,
      progressPercent: session.progressPercent,
      requiresConfirmation: session.requiresConfirmation,
      lastLocation: session.lastLocation,
    });
  }

  const distanceFromRouteMeters = minDistanceToRouteMeters(point, session.routePath);
  const progress = computeRouteProgress(point, session.routePath);
  const threshold = session.alertSettings.deviationThresholdMeters;
  const requiredCount = session.alertSettings.persistentCount;
  const now = Date.now();

  session.lastLocation = point;
  session.distanceFromRouteMeters = distanceFromRouteMeters;
  session.progressPercent = progress.progressPercent;
  session.totalMeters = progress.totalMeters;
  session.remainingMeters = progress.remainingMeters;

  let autoWhatsappAlert = null;

  if (session.status !== 'alert_sent') {
    if (distanceFromRouteMeters > threshold) {
      session.consecutiveDeviations += 1;

      if (
        session.consecutiveDeviations >= requiredCount &&
        now > session.deviationAcknowledgedUntil
      ) {
        if (
          session.alertSettings.autoWhatsappOnPathChange !== false &&
          !session.autoWhatsappDispatchedForCurrentDeviation
        ) {
          const waContacts = (session.contacts || []).filter((c) => c && c.notifyWhatsapp !== false);
          if (waContacts.length > 0) {
            autoWhatsappAlert = await sendEmergencyNotifications({
              alertType: 'DEVIATION',
              userName: session.userName,
              reason: 'Path changed from planned route — Automatic WhatsApp Alert',
              location: session.lastLocation,
              originLabel: session.origin?.label,
              destinationLabel: session.destination?.label,
              distanceFromRouteMeters,
              rideProvider: session.rideProvider,
              vehicleNumber: session.vehicleNumber,
              contacts: waContacts,
              channels: {
                sms: session.alertSettings.sms !== false,
                whatsapp: session.alertSettings.whatsapp !== false,
                push: true,
              },
            });
            session.autoWhatsappDispatchedForCurrentDeviation = true;
            session.alertsSent.push(autoWhatsappAlert);
            recordAlert(autoWhatsappAlert);
            pushNotification({
              userId: session.userId,
              category: 'alert_delivery_status',
              title: 'Auto WhatsApp Alert Sent (Path Changed)',
              message: `Sent automatic WhatsApp path-change alert (${distanceFromRouteMeters}m off route) to ${waContacts.map((c) => c.name).join(', ')}.`,
              channel: 'WhatsApp',
              deliveryStatus: autoWhatsappAlert.mode === 'live' ? 'delivered' : 'simulated',
              relatedJourney: `${session.origin?.label || 'Origin'} -> ${session.destination?.label || 'Destination'}`,
              journeyId: session.id,
            });
            wsHub.broadcastEvent({
              type: 'auto_whatsapp_path_alert',
              journeyId: session.id,
              alert: autoWhatsappAlert,
            });
          }
        }

        if (session.status !== 'awaiting_confirmation') {
          pushNotification({
            userId: session.userId,
            category: 'route_deviation',
            title: 'Route Deviation Detected',
            message: `Traveler is ${distanceFromRouteMeters}m off planned route. Safety confirmation requested.`,
            channel: 'Safety Check',
            deliveryStatus: 'awaiting_user',
            relatedJourney: `${session.origin?.label || 'Origin'} -> ${session.destination?.label || 'Destination'}`,
            journeyId: session.id,
          });
        }
        session.status = 'awaiting_confirmation';
        session.requiresConfirmation = true;
      } else {
        session.status = 'deviation_detected';
      }
    } else {
      session.consecutiveDeviations = 0;
      session.requiresConfirmation = false;
      session.autoWhatsappDispatchedForCurrentDeviation = false;
      session.status = 'on_track';
    }
  }

  wsHub.broadcastEvent({
    type: 'location_update',
    journeyId: session.id,
    userId: session.userId,
    status: session.status,
    distanceFromRouteMeters: session.distanceFromRouteMeters,
    progressPercent: session.progressPercent,
    lastLocation: session.lastLocation,
  });

  return res.json({
    journeyId: session.id,
    status: session.status,
    ignoredLowAccuracy: false,
    gpsAccuracyMeters: numericAccuracy,
    distanceFromRouteMeters: session.distanceFromRouteMeters,
    progressPercent: session.progressPercent,
    remainingMeters: session.remainingMeters,
    thresholdMeters: threshold,
    consecutiveDeviations: session.consecutiveDeviations,
    persistentCountRequired: requiredCount,
    requiresConfirmation: session.requiresConfirmation,
    autoWhatsappAlert,
    confirmationTimeoutSeconds: session.alertSettings.confirmationTimeoutSeconds || 30,
    lastLocation: session.lastLocation,
  });
});

app.post('/api/journeys/:id/confirm-deviation', async (req, res) => {
  const session = journeys.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Journey session not found.' });
  }

  const { action, contacts, userName } = req.body || {};
  if (Array.isArray(contacts)) {
    session.contacts = contacts;
  }
  if (userName) {
    session.userName = userName;
  }

  if (action === 'safe') {
    session.requiresConfirmation = false;
    session.consecutiveDeviations = 0;
    session.autoWhatsappDispatchedForCurrentDeviation = false;
    session.deviationAcknowledgedUntil = Date.now() + 60 * 1000;
    if (session.lastLocation && session.destination) {
      session.routePath = [
        { lat: session.lastLocation.lat, lng: session.lastLocation.lng },
        { lat: session.destination.lat, lng: session.destination.lng },
      ];
      session.distanceFromRouteMeters = 0;
    }
    session.status = 'on_track';
    pushNotification({
      userId: session.userId,
      category: 'route_deviation',
      title: 'Intentional Route Change Confirmed',
      message: 'Traveler confirmed safety. Planned path updated cleanly.',
      channel: 'System',
      deliveryStatus: 'confirmed_safe',
      relatedJourney: `${session.origin?.label || 'Origin'} -> ${session.destination?.label || 'Destination'}`,
      journeyId: session.id,
    });
    return res.json({
      journey: session,
      message: 'Route change confirmed. Journey marked On Track.',
    });
  }

  if (action === 'alert' || action === 'timeout') {
    const reason =
      action === 'timeout'
        ? 'Persistent route deviation (response timeout expired without safety confirmation)'
        : 'User requested emergency help after route deviation';

    const report = await sendEmergencyNotifications({
      alertType: 'DEVIATION',
      userName: session.userName,
      reason,
      location: session.lastLocation,
      originLabel: session.origin?.label,
      destinationLabel: session.destination?.label,
      distanceFromRouteMeters: session.distanceFromRouteMeters,
      rideProvider: session.rideProvider,
      vehicleNumber: session.vehicleNumber,
      contacts: session.contacts,
      channels: session.alertSettings,
    });

    session.requiresConfirmation = false;
    session.status = 'alert_sent';
    session.alertsSent.push(report);
    recordAlert(report);
    pushNotification({
      userId: session.userId,
      category: 'alert_delivery_status',
      title: 'Route Deviation Alert Dispatched',
      message: `Dispatched to ${report.deliveries.length} endpoints (${report.mode} mode).`,
      channel: 'WhatsApp · SMS',
      deliveryStatus: report.mode === 'live' ? 'delivered' : 'simulated',
      relatedJourney: `${session.origin?.label || 'Origin'} -> ${session.destination?.label || 'Destination'}`,
      journeyId: session.id,
    });

    wsHub.broadcastEvent({ type: 'deviation_alert', journeyId: session.id, alert: report });

    return res.json({
      journey: session,
      alert: report,
    });
  }

  return res.status(400).json({ error: 'Invalid action. Use "safe", "alert", or "timeout".' });
});

app.post('/api/journeys/:id/vehicle', (req, res) => {
  const session = journeys.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Journey session not found.' });
  }
  const { vehicleNumber, rideProvider } = req.body || {};
  if (rideProvider) session.rideProvider = String(rideProvider).trim();
  if (typeof vehicleNumber === 'string') {
    session.vehicleNumber = vehicleNumber.trim().toUpperCase();
  }
  wsHub.broadcastEvent({ type: 'journey_vehicle_updated', journey: session });
  return res.json({ journey: session });
});

app.post('/api/journeys/:id/stop', (req, res) => {
  const session = journeys.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Journey session not found.' });
  }

  session.status = 'completed';
  session.requiresConfirmation = false;
  session.stoppedAt = new Date().toISOString();
  const owner = usersById.get(session.userId);
  if (owner?.privacy?.autoStopOnArrival !== false) {
    session.shareWithGuardians = false;
  }

  pushNotification({
    userId: session.userId,
    category: 'tracking_stopped',
    title: 'Tracking Stopped · Journey Completed',
    message: `Trip to ${session.destination?.label || 'destination'} ended and live location sharing stopped.`,
    channel: 'System',
    deliveryStatus: 'completed',
    relatedJourney: `${session.origin?.label || 'Origin'} -> ${session.destination?.label || 'Destination'}`,
    journeyId: session.id,
  });

  wsHub.broadcastEvent({ type: 'journey_stopped', journeyId: session.id, userId: session.userId });

  return res.json({ journey: session });
});

app.delete('/api/journeys/:id', (req, res) => {
  const session = journeys.get(req.params.id);
  if (!session) {
    return res.status(404).json({ error: 'Journey session not found.' });
  }
  journeys.delete(req.params.id);
  wsHub.broadcastEvent({ type: 'journey_deleted', journeyId: req.params.id, userId: session.userId });
  return res.json({ ok: true, id: req.params.id });
});

// ==========================================
// EMERGENCY SOS, RESOLUTION & DIRECT MESSAGING
// ==========================================

app.post('/api/alerts/sos', async (req, res) => {
  const { journeyId, userId, userName, location, contacts, reason, channels, rideProvider, vehicleNumber } = req.body || {};

  let session = null;
  if (journeyId && journeys.has(journeyId)) {
    session = journeys.get(journeyId);
  }

  const resolvedUser = resolveSessionUser(req);
  const effectiveUserId = userId || session?.userId || resolvedUser?.id || 'usr_priya_demo';
  const effectiveContacts = Array.isArray(contacts)
    ? contacts
    : session?.contacts || resolvedUser?.contacts || [];
  const effectiveLocation = location || session?.lastLocation || null;

  const report = await sendEmergencyNotifications({
    alertType: 'SOS',
    userName: userName || session?.userName || resolvedUser?.name || 'SANKET User',
    reason: reason || 'Manual Emergency SOS Button Triggered',
    location: effectiveLocation,
    originLabel: session?.origin?.label,
    destinationLabel: session?.destination?.label,
    distanceFromRouteMeters: session?.distanceFromRouteMeters,
    rideProvider: rideProvider || session?.rideProvider,
    vehicleNumber: vehicleNumber || session?.vehicleNumber,
    contacts: effectiveContacts,
    channels: channels || session?.alertSettings || { sms: true, whatsapp: true, push: true },
  });

  if (session) {
    session.status = 'alert_sent';
    session.requiresConfirmation = false;
    session.alertsSent.push(report);
  }

  recordAlert(report);
  pushNotification({
    userId: effectiveUserId,
    category: 'sos_activated',
    title: 'SOS Activated',
    message: `Emergency SOS dispatched via WhatsApp, SMS & Push (${report.deliveries.length} deliveries).`,
    channel: 'SOS · WhatsApp · SMS · Push',
    deliveryStatus: report.mode === 'live' ? 'delivered' : 'simulated',
    relatedJourney: session
      ? `${session.origin?.label || 'Origin'} -> ${session.destination?.label || 'Destination'}`
      : 'Standalone SOS',
    journeyId: session?.id || null,
  });

  wsHub.broadcastEvent({ type: 'sos_activated', alert: report, userId: effectiveUserId });

  return res.json({ alert: report });
});

app.post('/api/alerts/:id/resolve', async (req, res) => {
  const alert = alertHistory.find((a) => a.id === req.params.id);
  if (!alert) {
    return res.status(404).json({ error: 'Alert record not found.' });
  }
  const { resolutionNote } = req.body || {};
  alert.status = 'resolved';
  alert.resolvedAt = new Date().toISOString();
  alert.resolutionNote = resolutionNote || 'Marked safe / false alarm by user';

  const resolvedUser = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const clearReport = await sendEmergencyNotifications({
    alertType: 'SOS_RESOLVED',
    userName: resolvedUser?.name || 'SHEGUARD User',
    reason: alert.resolutionNote,
    location: alert.location,
    contacts: resolvedUser?.contacts || [],
    channels: { sms: true, whatsapp: true, push: true },
  });
  recordAlert(clearReport);

  pushNotification({
    userId: resolvedUser?.id || 'usr_priya_demo',
    category: 'alert_delivery_status',
    title: 'Emergency Alert Cancelled / Resolved',
    message: 'All-clear false-alarm update sent to trusted contacts.',
    channel: 'WhatsApp · SMS',
    deliveryStatus: clearReport.mode === 'live' ? 'delivered' : 'simulated',
    relatedJourney: 'SOS Resolution',
  });

  wsHub.broadcastEvent({ type: 'sos_resolved', alertId: alert.id, clearReport });

  return res.json({ ok: true, alert, clearReport });
});

app.get('/api/alerts', (_req, res) => {
  res.json({ alerts: alertHistory });
});

app.post('/api/notifications/whatsapp', async (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const { message, contacts, location } = req.body || {};
  const report = await sendEmergencyNotifications({
    alertType: 'JOURNEY_START',
    userName: user?.name || 'SHEGUARD User',
    reason: message || 'SHEGUARD WhatsApp Safety Notification',
    location: location || null,
    contacts: Array.isArray(contacts) ? contacts : user?.contacts || [],
    channels: { sms: false, whatsapp: true, push: false },
  });
  recordAlert(report);
  return res.json({ report });
});

app.post('/api/notifications/sms', async (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const { message, contacts, location } = req.body || {};
  const report = await sendEmergencyNotifications({
    alertType: 'JOURNEY_START',
    userName: user?.name || 'SHEGUARD User',
    reason: message || 'SHEGUARD SMS Safety Notification',
    location: location || null,
    contacts: Array.isArray(contacts) ? contacts : user?.contacts || [],
    channels: { sms: true, whatsapp: false, push: false },
  });
  recordAlert(report);
  return res.json({ report });
});

// ==========================================
// NOTIFICATIONS FEED
// ==========================================

app.get('/api/notifications', (req, res) => {
  const user = resolveSessionUser(req);
  const targetUserId = req.query.userId || user?.id;
  const category = req.query.category || null;
  let items = notificationsFeed;

  if (user?.role === 'parent') {
    const wardIds = new Set(user.linkedWardIds || []);
    wardIds.add(user.id);
    items = notificationsFeed.filter((n) => wardIds.has(n.userId));
  } else if (targetUserId) {
    items = notificationsFeed.filter((n) => n.userId === targetUserId);
  }

  if (category && category !== 'all') {
    items = items.filter((n) => n.category === category);
  }

  return res.json({ notifications: items });
});

app.post('/api/notifications/read', (req, res) => {
  const user = resolveSessionUser(req);
  const { id } = req.body || {};
  for (const item of notificationsFeed) {
    if ((!id || item.id === id) && (!user || item.userId === user.id || user.role === 'parent')) {
      item.read = true;
    }
  }
  return res.json({ ok: true });
});

// ==========================================
// PARENT / GUARDIAN PORTAL ENDPOINTS (STRICT SHARING CONSENT)
// ==========================================

app.post('/api/guardian/link', (req, res) => {
  const guardian = resolveSessionUser(req);
  if (!guardian) {
    return res.status(401).json({ error: 'Login as a Parent/Guardian to link a ward.' });
  }
  const { pairingCode } = req.body || {};
  const normalized = String(pairingCode || '').trim().toUpperCase();
  const wardId = userIdByPairingCode.get(normalized);
  if (!wardId) {
    return res.status(404).json({ error: `No traveler found for pairing code "${normalized}".` });
  }
  const ward = usersById.get(wardId);
  if (!ward || ward.id === guardian.id) {
    return res.status(400).json({ error: 'Invalid traveler pairing code.' });
  }
  if (!guardian.linkedWardIds.includes(ward.id)) {
    guardian.linkedWardIds.push(ward.id);
  }
  if (!ward.privacy.authorizedGuardianIds.includes(guardian.id)) {
    ward.privacy.authorizedGuardianIds.push(guardian.id);
  }

  pushNotification({
    userId: ward.id,
    category: 'journey_started',
    title: 'Guardian Linked',
    message: `${guardian.name} linked as a Parent/Guardian using code ${normalized}.`,
    channel: 'Guardian Portal',
    deliveryStatus: 'authorized',
  });

  return res.json({
    ok: true,
    ward: sanitizeUser(ward),
    linkedWardIds: guardian.linkedWardIds,
  });
});

app.get('/api/guardian/wards', (req, res) => {
  const guardian = resolveSessionUser(req) || usersById.get('usr_guardian_demo');
  const wardIds = guardian?.linkedWardIds || [];
  const wards = wardIds
    .map((id) => usersById.get(id))
    .filter(Boolean)
    .map((ward) => {
      const authorized = isGuardianAuthorizedForWard(guardian, ward);
      const wardJourneys = listJourneysForUser(ward.id);
      const rawActive = wardJourneys.find((j) => j.status !== 'completed') || null;
      const activeJourney = authorized && rawActive && rawActive.shareWithGuardians ? rawActive : null;

      return {
        id: ward.id,
        name: ward.name,
        email: ward.email,
        phone: ward.phone,
        pairingCode: ward.pairingCode,
        sharingEnabled: authorized,
        androidDevice: authorized ? ward.androidDevice : null,
        activeJourney,
        recentJourneys: authorized ? wardJourneys.slice(0, 6) : [],
      };
    });

  return res.json({ wards });
});

app.post('/api/guardian/welfare-check', (req, res) => {
  const guardian = resolveSessionUser(req) || usersById.get('usr_guardian_demo');
  const { wardId, message } = req.body || {};
  if (!wardId || !usersById.has(wardId)) {
    return res.status(404).json({ error: 'Ward not found.' });
  }
  const ward = usersById.get(wardId);
  if (!isGuardianAuthorizedForWard(guardian, ward)) {
    return res.status(403).json({ error: 'Guardian access has been paused or revoked by user.' });
  }
  const note = pushNotification({
    userId: wardId,
    category: 'alert_delivery_status',
    title: `Welfare Check from ${guardian.name}`,
    message: message || 'Your Parent/Guardian requested a quick safety check-in.',
    channel: 'Guardian Push',
    deliveryStatus: 'delivered',
  });
  wsHub.broadcastEvent({ type: 'welfare_check', wardId, notification: note });
  return res.json({ ok: true, notification: note });
});

// ==========================================
// ANDROID COMPANION INTEGRATION ENDPOINTS
// ==========================================

app.post('/api/android/pair', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const { deviceName, deviceId, appVersion, batteryPercent, gpsPermission } = req.body || {};

  user.androidDevice = {
    deviceName: deviceName || 'Android Companion Device',
    deviceId: deviceId || `AND-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    appVersion: appVersion || '2.4.0',
    batteryPercent: typeof batteryPercent === 'number' ? batteryPercent : 92,
    gpsPermission: gpsPermission || 'always',
    lastHeartbeatAt: new Date().toISOString(),
    connected: true,
  };

  pushNotification({
    userId: user.id,
    category: 'journey_started',
    title: 'Android Companion Paired',
    message: `${user.androidDevice.deviceName} is connected for FusedLocationProvider background sync.`,
    channel: 'Android App',
    deliveryStatus: 'connected',
  });

  return res.json({ ok: true, androidDevice: user.androidDevice });
});

app.post('/api/android/telemetry', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  const { batteryPercent, gpsPermission, lat, lng, accuracy, journeyId, sosTriggered } =
    req.body || {};

  if (!user.androidDevice) {
    user.androidDevice = {
      deviceName: 'SHEGUARD Android App',
      deviceId: 'AND-LIVE',
      appVersion: '2.4.0',
      connected: true,
    };
  }
  if (typeof batteryPercent === 'number') {
    user.androidDevice.batteryPercent = batteryPercent;
  }
  if (gpsPermission) {
    user.androidDevice.gpsPermission = gpsPermission;
  }
  user.androidDevice.lastHeartbeatAt = new Date().toISOString();
  user.androidDevice.connected = true;

  let journeyUpdate = null;
  if (journeyId && journeys.has(journeyId) && typeof lat === 'number' && typeof lng === 'number') {
    const session = journeys.get(journeyId);
    if (session.status !== 'completed') {
      const dist = minDistanceToRouteMeters({ lat, lng }, session.routePath);
      const prog = computeRouteProgress({ lat, lng }, session.routePath);
      session.lastLocation = {
        lat,
        lng,
        accuracy: typeof accuracy === 'number' ? accuracy : 10,
        timestamp: new Date().toISOString(),
        source: 'android',
      };
      session.distanceFromRouteMeters = dist;
      session.progressPercent = prog.progressPercent;
      journeyUpdate = {
        journeyId: session.id,
        status: session.status,
        distanceFromRouteMeters: dist,
        progressPercent: prog.progressPercent,
      };
    }
  }

  return res.json({
    ok: true,
    androidDevice: user.androidDevice,
    journeyUpdate,
    sosAcknowledged: Boolean(sosTriggered),
  });
});

app.get('/api/android/status', (req, res) => {
  const user = resolveSessionUser(req) || usersById.get('usr_priya_demo');
  return res.json({ androidDevice: user?.androidDevice || null });
});

// ==========================================
// PUBLIC CONTACT FORM & STATIC SPA FALLBACK
// ==========================================

app.post('/api/contact-form', (req, res) => {
  const { name, email, message } = req.body || {};
  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Name, email, and message are required.' });
  }
  const inquiry = {
    id: `inq_${Date.now()}`,
    name: String(name).trim(),
    email: String(email).trim(),
    message: String(message).trim(),
    createdAt: new Date().toISOString(),
  };
  contactInquiries.unshift(inquiry);
  return res.status(201).json({ ok: true, inquiry });
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

function createSheguardServer() {
  const httpServer = http.createServer(app);
  wsHub = attachWebSocketServer(httpServer);
  return httpServer;
}

if (require.main === module) {
  const server = createSheguardServer();
  server.listen(PORT, '0.0.0.0', () => {
    const netUrls = getLocalNetworkUrls(PORT);
    console.log(`SHEGUARD server running at http://localhost:${PORT}`);
    if (netUrls.length > 0) {
      console.log(`Mobile / LAN access: ${netUrls.join(', ')}`);
    }
  });
}

module.exports = {
  app,
  createSheguardServer,
  journeys,
  alertHistory,
  notificationsFeed,
};
