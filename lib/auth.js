const crypto = require('crypto');

const TOKEN_SECRET =
  process.env.AUTH_SECRET || crypto.createHash('sha256').update('sheguard-dev-secret-2026').digest('hex');

const usersById = new Map();
const userIdByEmail = new Map();
const userIdByPairingCode = new Map();
const otpStore = new Map();

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expected] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expected, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function signToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(
    JSON.stringify({
      ...payload,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function generatePairingCode() {
  let code;
  do {
    const num = Math.floor(1000 + Math.random() * 9000);
    code = `SG-${num}`;
  } while (userIdByPairingCode.has(code));
  return code;
}

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    role: user.role,
    pairingCode: user.pairingCode,
    linkedWardIds: [...(user.linkedWardIds || [])],
    contacts: [...(user.contacts || [])],
    settings: { ...(user.settings || {}) },
    privacy: {
      ...(user.privacy || {}),
      authorizedGuardianIds: [...(user.privacy?.authorizedGuardianIds || [])],
    },
    androidDevice: user.androidDevice ? { ...user.androidDevice } : null,
    createdAt: user.createdAt,
  };
}

function createUserRecord({
  id,
  name,
  email,
  phone = '',
  password,
  role = 'user',
  pairingCode,
  contacts = [],
  linkedWardIds = [],
  authorizedGuardianIds = [],
}) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const safeRole = role === 'parent' ? 'parent' : 'user';
  const code = pairingCode || generatePairingCode();
  const user = {
    id: id || `usr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    name: String(name || normalizedEmail.split('@')[0] || 'SHEGUARD User').trim(),
    email: normalizedEmail,
    phone: String(phone || '').trim(),
    passwordHash: hashPassword(password),
    role: safeRole,
    pairingCode: code,
    linkedWardIds,
    contacts,
    settings: {
      sms: true,
      whatsapp: true,
      autoWhatsappOnPathChange: true,
      push: true,
      autoAlertOnTimeout: true,
      deviationThresholdMeters: 100,
      persistentCount: 3,
      confirmationTimeoutSeconds: 30,
      maxGpsAccuracyMeters: 80,
      shareBatteryStatus: true,
    },
    privacy: {
      liveSharingEnabled: true,
      shareWithGuardians: true,
      sharingDurationMinutes: 120,
      autoStopOnArrival: true,
      authorizedGuardianIds,
    },
    androidDevice: null,
    createdAt: new Date().toISOString(),
  };

  usersById.set(user.id, user);
  userIdByEmail.set(user.email, user.id);
  userIdByPairingCode.set(user.pairingCode, user.id);
  return user;
}

function seedDemoAccounts() {
  if (userIdByEmail.has('priya@sheguard.app')) return;

  const guardian = createUserRecord({
    id: 'usr_guardian_demo',
    name: 'Meera Sharma',
    email: 'guardian@sheguard.app',
    phone: '+91 9876543210',
    password: 'Password123!',
    role: 'parent',
    pairingCode: 'SG-9104',
    linkedWardIds: ['usr_priya_demo'],
    contacts: [],
  });

  const priya = createUserRecord({
    id: 'usr_priya_demo',
    name: 'Priya Sharma',
    email: 'priya@sheguard.app',
    phone: '+91 9876543210',
    password: 'Password123!',
    role: 'user',
    pairingCode: 'SG-4821',
    authorizedGuardianIds: [guardian.id],
    contacts: [
      {
        id: 'cnt_mom',
        name: 'Meera Sharma (Mom)',
        phone: '+91 9876543210',
        relation: 'Mother / Guardian',
        priority: 'Primary',
        notifySms: true,
        notifyWhatsapp: true,
        notifyOnJourney: true,
        verified: true,
        consentGranted: true,
      },
      {
        id: 'cnt_dad',
        name: 'Rajesh Sharma (Dad)',
        phone: '+91 9820112233',
        relation: 'Father / Guardian',
        priority: 'Secondary',
        notifySms: true,
        notifyWhatsapp: true,
        notifyOnJourney: true,
        verified: true,
        consentGranted: true,
      },
      {
        id: 'cnt_sis',
        name: 'Ananya (Sister)',
        phone: '+91 9765432109',
        relation: 'Sister',
        priority: 'Secondary',
        notifySms: false,
        notifyWhatsapp: true,
        notifyOnJourney: false,
        verified: false,
        consentGranted: true,
      },
    ],
  });

  priya.androidDevice = {
    deviceName: 'Pixel 8 Pro · SHEGUARD Android',
    deviceId: 'AND-PX8-4821',
    appVersion: '2.4.0',
    batteryPercent: 84,
    gpsPermission: 'always',
    lastHeartbeatAt: new Date().toISOString(),
    connected: true,
  };
}

seedDemoAccounts();

function registerUser({ name, email, phone, password, role }) {
  const rawIdentifier = String(email || phone || '').trim();
  const cleanDigits = rawIdentifier.replace(/\D/g, '');
  const normalizedEmail = rawIdentifier.includes('@')
    ? rawIdentifier.toLowerCase()
    : cleanDigits
    ? `${cleanDigits}@sheguard.app`
    : '';
  if (!normalizedEmail) {
    throw new Error('A valid mobile number or email address is required.');
  }
  if (!password || String(password).length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (userIdByEmail.has(normalizedEmail)) {
    throw new Error('An account with this email or mobile number already exists.');
  }

  const user = createUserRecord({
    name,
    email: normalizedEmail,
    phone: phone || (rawIdentifier.includes('@') ? '' : rawIdentifier),
    password,
    role,
  });
  const token = signToken({ sub: user.id, role: user.role, email: user.email });
  return { user: sanitizeUser(user), token };
}

function authenticateUser({ email, identifier, password }) {
  const raw = String(identifier || email || '').trim();
  const normalizedEmail = raw.toLowerCase();
  let userId = userIdByEmail.get(normalizedEmail);

  // Also match by mobile number digits
  if (!userId) {
    const digits = raw.replace(/\D/g, '').slice(-10);
    if (digits.length >= 10) {
      for (const u of usersById.values()) {
        const uDigits = String(u.phone || '').replace(/\D/g, '').slice(-10);
        if (uDigits && uDigits === digits) {
          userId = u.id;
          break;
        }
      }
    }
  }

  const user = userId ? usersById.get(userId) : null;
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new Error('Invalid mobile number / email or password.');
  }
  const token = signToken({ sub: user.id, role: user.role, email: user.email });
  return { user: sanitizeUser(user), token };
}

function requestOtp(identifier, purpose = 'verification') {
  const key = String(identifier || '').trim().toLowerCase();
  if (!key) throw new Error('Email or phone number is required.');
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = Date.now() + 10 * 60 * 1000;
  otpStore.set(key, { code, purpose, expiresAt, verified: false });
  return {
    identifier: key,
    purpose,
    expiresInSeconds: 600,
    demoOtp: code,
  };
}

function verifyOtpCode(identifier, code) {
  const key = String(identifier || '').trim().toLowerCase();
  const entry = otpStore.get(key);
  if (!entry) {
    throw new Error('No OTP requested for this account. Please request a new code.');
  }
  if (Date.now() > entry.expiresAt) {
    otpStore.delete(key);
    throw new Error('OTP code has expired. Please request a new code.');
  }
  if (String(code).trim() !== entry.code) {
    throw new Error('Invalid 6-digit OTP code.');
  }
  entry.verified = true;
  return { verified: true, identifier: key, purpose: entry.purpose };
}

function resetPasswordWithOtp(identifier, code, newPassword) {
  const verification = verifyOtpCode(identifier, code);
  if (!newPassword || String(newPassword).length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  const userId = userIdByEmail.get(verification.identifier);
  const user = userId ? usersById.get(userId) : null;
  if (!user) {
    throw new Error('No registered user found with this email.');
  }
  user.passwordHash = hashPassword(newPassword);
  otpStore.delete(verification.identifier);
  return { ok: true, email: user.email };
}

function updateUserProfile(user, { name, phone }) {
  if (!user) throw new Error('User not found.');
  if (name && String(name).trim()) user.name = String(name).trim();
  if (phone !== undefined) user.phone = String(phone).trim();
  return sanitizeUser(user);
}

function changeUserPassword(user, currentPassword, newPassword) {
  if (!user) throw new Error('User not found.');
  if (!verifyPassword(currentPassword, user.passwordHash)) {
    throw new Error('Current password is incorrect.');
  }
  if (!newPassword || String(newPassword).length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  user.passwordHash = hashPassword(newPassword);
  return { ok: true };
}

function deleteUserAccount(userId) {
  const user = usersById.get(userId);
  if (!user) return false;
  usersById.delete(userId);
  userIdByEmail.delete(user.email);
  userIdByPairingCode.delete(user.pairingCode);
  return true;
}

function getUserFromAuthHeader(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload || !payload.sub) return null;
  return usersById.get(payload.sub) || null;
}

module.exports = {
  usersById,
  userIdByEmail,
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
  signToken,
};
