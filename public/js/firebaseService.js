const DEMO_USER_KEY = 'sheguard_demo_current_user';
const DEMO_USERS_KEY = 'sheguard_demo_users';
const DEMO_CONTACTS_KEY = 'sheguard_demo_contacts';
const DEMO_PREFS_KEY = 'sheguard_demo_prefs';

const DEFAULT_DEMO_CONTACTS = [
  {
    id: 'demo_c1',
    name: 'Mom',
    phone: '+91 9876543210',
    relation: 'Mother',
    priority: 'Primary',
  },
  {
    id: 'demo_c2',
    name: 'Sister',
    phone: '+91 9765432109',
    relation: 'Sister',
    priority: 'Secondary',
  },
];

let firebaseMode = 'demo';
let fbAuth = null;
let fbDb = null;
let fbModules = null;
let authListenerCallback = null;

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

export function getFirebaseMode() {
  return firebaseMode;
}

export async function initFirebaseService(firebaseStatus) {
  if (!firebaseStatus?.configured || !firebaseStatus.config) {
    firebaseMode = 'demo';
    return { mode: 'demo' };
  }

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'),
      import('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js'),
    ]);

    const app = appMod.initializeApp(firebaseStatus.config);
    fbAuth = authMod.getAuth(app);
    fbDb = fsMod.getFirestore(app);
    fbModules = { ...authMod, ...fsMod };
    firebaseMode = 'live';
    return { mode: 'live' };
  } catch (err) {
    console.warn('Firebase SDK failed to initialize, falling back to Demo Mode:', err);
    firebaseMode = 'demo';
    return { mode: 'demo', error: err.message };
  }
}

export function subscribeAuthState(callback) {
  authListenerCallback = callback;

  if (firebaseMode === 'live' && fbAuth && fbModules) {
    return fbModules.onAuthStateChanged(fbAuth, (user) => {
      if (user) {
        callback({
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || user.email?.split('@')[0] || 'User',
          isDemo: false,
        });
      } else {
        callback(null);
      }
    });
  }

  const demoUser = loadJson(DEMO_USER_KEY, null);
  callback(demoUser);
  return () => {};
}

export async function loginWithEmail(email, password) {
  if (firebaseMode === 'live' && fbAuth && fbModules) {
    const cred = await fbModules.signInWithEmailAndPassword(fbAuth, email, password);
    return {
      uid: cred.user.uid,
      email: cred.user.email,
      displayName: cred.user.displayName || email.split('@')[0],
      isDemo: false,
    };
  }

  const users = loadJson(DEMO_USERS_KEY, {});
  const normalized = email.trim().toLowerCase();
  const existing = users[normalized];
  if (existing && existing.password !== password) {
    throw new Error('Incorrect password for this demo account.');
  }

  const user = existing
    ? { uid: existing.uid, email: existing.email, displayName: existing.displayName, isDemo: true }
    : {
        uid: `demo_${Date.now()}`,
        email: normalized,
        displayName: normalized.split('@')[0] || 'Priya',
        isDemo: true,
      };

  if (!existing) {
    users[normalized] = { ...user, password };
    saveJson(DEMO_USERS_KEY, users);
  }
  saveJson(DEMO_USER_KEY, user);
  if (authListenerCallback) authListenerCallback(user);
  return user;
}

export async function signupWithEmail(name, email, password) {
  if (firebaseMode === 'live' && fbAuth && fbModules) {
    const cred = await fbModules.createUserWithEmailAndPassword(fbAuth, email, password);
    if (name) {
      await fbModules.updateProfile(cred.user, { displayName: name });
    }
    return {
      uid: cred.user.uid,
      email: cred.user.email,
      displayName: name || email.split('@')[0],
      isDemo: false,
    };
  }

  const users = loadJson(DEMO_USERS_KEY, {});
  const normalized = email.trim().toLowerCase();
  if (users[normalized]) {
    throw new Error('An account with this email already exists in Demo Mode.');
  }

  const user = {
    uid: `demo_${Date.now()}`,
    email: normalized,
    displayName: name?.trim() || normalized.split('@')[0] || 'Priya',
    isDemo: true,
  };
  users[normalized] = { ...user, password };
  saveJson(DEMO_USERS_KEY, users);
  saveJson(DEMO_USER_KEY, user);
  if (authListenerCallback) authListenerCallback(user);
  return user;
}

export async function loginWithGoogle() {
  if (firebaseMode === 'live' && fbAuth && fbModules) {
    const provider = new fbModules.GoogleAuthProvider();
    const cred = await fbModules.signInWithPopup(fbAuth, provider);
    return {
      uid: cred.user.uid,
      email: cred.user.email || '',
      displayName: cred.user.displayName || 'User',
      isDemo: false,
    };
  }

  const demoUser = {
    uid: 'demo_google_user',
    email: 'priya.demo@sheguard.app',
    displayName: 'Priya',
    isDemo: true,
  };
  saveJson(DEMO_USER_KEY, demoUser);
  if (authListenerCallback) authListenerCallback(demoUser);
  return demoUser;
}

export async function loginInstantDemo() {
  const demoUser = {
    uid: 'demo_priya',
    email: 'priya@sheguard.demo',
    displayName: 'Priya',
    isDemo: true,
  };
  saveJson(DEMO_USER_KEY, demoUser);
  if (authListenerCallback) authListenerCallback(demoUser);
  return demoUser;
}

export async function resetPassword(email) {
  if (firebaseMode === 'live' && fbAuth && fbModules) {
    await fbModules.sendPasswordResetEmail(fbAuth, email);
    return 'Password reset email sent via Firebase.';
  }
  return 'Demo Mode: Password reset simulated (any new account or Demo Login works).';
}

export async function logoutUser() {
  if (firebaseMode === 'live' && fbAuth && fbModules) {
    await fbModules.signOut(fbAuth);
    return;
  }
  localStorage.removeItem(DEMO_USER_KEY);
  if (authListenerCallback) authListenerCallback(null);
}

// Contacts CRUD
export async function getContacts(uid) {
  if (firebaseMode === 'live' && fbDb && fbModules && uid) {
    const colRef = fbModules.collection(fbDb, 'users', uid, 'contacts');
    const snap = await fbModules.getDocs(colRef);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  const existing = loadJson(`${DEMO_CONTACTS_KEY}_${uid}`, null);
  if (existing) return existing;
  saveJson(`${DEMO_CONTACTS_KEY}_${uid}`, DEFAULT_DEMO_CONTACTS);
  return DEFAULT_DEMO_CONTACTS;
}

export async function saveContact(uid, contact) {
  if (firebaseMode === 'live' && fbDb && fbModules && uid) {
    const id = contact.id || `c_${Date.now()}`;
    const docRef = fbModules.doc(fbDb, 'users', uid, 'contacts', id);
    const payload = {
      name: contact.name,
      phone: contact.phone,
      relation: contact.relation || '',
      priority: contact.priority || 'Primary',
      updatedAt: new Date().toISOString(),
    };
    await fbModules.setDoc(docRef, payload, { merge: true });
    return { id, ...payload };
  }

  const list = await getContacts(uid);
  const id = contact.id || `demo_c_${Date.now()}`;
  const item = {
    id,
    name: contact.name,
    phone: contact.phone,
    relation: contact.relation || '',
    priority: contact.priority || 'Primary',
  };
  const idx = list.findIndex((c) => c.id === id);
  if (idx >= 0) {
    list[idx] = item;
  } else {
    list.push(item);
  }
  saveJson(`${DEMO_CONTACTS_KEY}_${uid}`, list);
  return item;
}

export async function deleteContact(uid, contactId) {
  if (firebaseMode === 'live' && fbDb && fbModules && uid) {
    const docRef = fbModules.doc(fbDb, 'users', uid, 'contacts', contactId);
    await fbModules.deleteDoc(docRef);
    return;
  }

  const list = await getContacts(uid);
  const updated = list.filter((c) => c.id !== contactId);
  saveJson(`${DEMO_CONTACTS_KEY}_${uid}`, updated);
}

// Notification Preferences
export async function getNotificationPrefs(uid) {
  const defaults = { sms: true, whatsapp: true, autoAlertOnTimeout: true };
  if (firebaseMode === 'live' && fbDb && fbModules && uid) {
    const docRef = fbModules.doc(fbDb, 'users', uid, 'settings', 'alerts');
    const snap = await fbModules.getDoc(docRef);
    return snap.exists() ? { ...defaults, ...snap.data() } : defaults;
  }
  return { ...defaults, ...loadJson(`${DEMO_PREFS_KEY}_${uid}`, {}) };
}

export async function saveNotificationPrefs(uid, prefs) {
  if (firebaseMode === 'live' && fbDb && fbModules && uid) {
    const docRef = fbModules.doc(fbDb, 'users', uid, 'settings', 'alerts');
    await fbModules.setDoc(docRef, prefs, { merge: true });
    return;
  }
  saveJson(`${DEMO_PREFS_KEY}_${uid}`, prefs);
}

// Journey Persistence
export async function saveJourneyRecord(uid, journey) {
  if (firebaseMode === 'live' && fbDb && fbModules && uid && journey?.id) {
    const docRef = fbModules.doc(fbDb, 'users', uid, 'journeys', journey.id);
    await fbModules.setDoc(
      docRef,
      {
        id: journey.id,
        originLabel: journey.origin?.label || '',
        destinationLabel: journey.destination?.label || '',
        status: journey.status,
        startedAt: journey.startedAt,
        stoppedAt: journey.stoppedAt || null,
        lastLocation: journey.lastLocation || null,
      },
      { merge: true }
    );
  }
}
