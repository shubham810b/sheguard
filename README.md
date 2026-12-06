# SHEGUARD — Your Journey. Your Safety. Your Control.

A complete, responsive women safety and live journey protection platform with a multi-page SaaS web application, Parent/Guardian portal, Google Maps integration, WebSocket real-time sync, GPS accuracy-aware route deviation detection, WhatsApp Cloud API & Indian SMS gateway notifications, Firebase Firestore security rules, and a Kotlin Android companion application.

## 1. Project Folder Structure

```
sheguard/
├── server.js                      # Express API + WebSocket server + rate limiting
├── .env.example                   # Environment variables template
├── package.json
├── lib/
│   ├── auth.js                    # Scrypt password hashing, HMAC tokens, OTP, privacy & roles
│   ├── geo.js                     # Haversine distance, point-to-segment, route progress
│   ├── notifications.js           # WhatsApp Cloud API, Indian SMS (Fast2SMS/MSG91), Twilio, FCM
│   ├── rateLimit.js               # Sliding-window API & auth rate limiter
│   └── wsServer.js                # Pure Node RFC-6455 WebSocket broadcaster
├── firebase/
│   ├── firebase.json              # Firebase Hosting + Cloud Run rewrite config
│   └── firestore.rules            # Strict user & authorized-guardian Firestore rules
├── public/
│   ├── index.html                 # Multi-page SaaS UI (Landing, Auth, User & Guardian portals)
│   ├── styles.css                 # Design system (#111C35, #7967EF, #F7F8FC, #FF7373, #20B879)
│   └── js/
│       ├── apiClient.js           # Authenticated fetch client & token storage
│       ├── firebaseService.js     # Optional Firebase Auth + Firestore adapter
│       ├── mapsService.js         # Google Maps JS + Places + Directions / Leaflet fallback
│       └── app.js                 # Multi-page state, WebSocket sync, SOS workflow & privacy
├── android/
│   ├── settings.gradle.kts
│   ├── README_ANDROID.md
│   └── app/
│       ├── build.gradle.kts       # Jetpack Compose, Maps Compose, Play Services Location, Retrofit
│       └── src/main/
│           ├── AndroidManifest.xml
│           └── java/com/sheguard/app/
│               ├── MainActivity.kt
│               ├── network/SheguardApi.kt
│               └── service/LocationTrackingService.kt
└── test/
    └── routeMonitor.test.js       # Geo, GPS accuracy, auth, privacy, guardian & SOS tests
```

## 2. Backend API Reference

- **Auth & Profile**: `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/request-otp`, `POST /api/auth/verify-otp`, `POST /api/auth/reset-password`, `GET /api/auth/me`, `PUT /api/profile`, `POST /api/profile/password`
- **Trusted Contacts**: `GET /api/contacts`, `POST /api/contacts`, `PUT /api/contacts/:id`, `POST /api/contacts/:id/verify`, `DELETE /api/contacts/:id`
- **Journeys & Route Deviation**: `GET /api/journeys`, `POST /api/journeys/start`, `GET /api/journeys/:id`, `GET /api/journeys/:id/location`, `POST /api/journeys/:id/location`, `POST /api/journeys/:id/confirm-deviation`, `POST /api/journeys/:id/stop`
- **Emergency SOS & Messaging**: `POST /api/alerts/sos`, `POST /api/alerts/:id/resolve`, `GET /api/alerts`, `POST /api/notifications/whatsapp`, `POST /api/notifications/sms`
- **Notifications & Privacy**: `GET /api/notifications`, `POST /api/notifications/read`, `GET /api/privacy`, `PUT /api/privacy`, `POST /api/privacy/revoke-guardian`, `DELETE /api/privacy/history`, `DELETE /api/privacy/account`
- **Parent / Guardian Portal**: `POST /api/guardian/link`, `GET /api/guardian/wards`, `POST /api/guardian/welfare-check`
- **Android Companion**: `POST /api/android/pair`, `POST /api/android/telemetry`, `GET /api/android/status`

## 3. Firebase Database Structure (`firestore.rules`)

- `users/{userId}` — Profile, `role` (`user` | `parent`), `pairingCode`, `settings`, `privacy` (`liveSharingEnabled`, `shareWithGuardians`, `authorizedGuardianIds`)
  - `users/{userId}/contacts/{contactId}` — Name, phone, priority, `verified`, `notifySms`, `notifyWhatsapp`, `notifyOnJourney`
  - `users/{userId}/notifications/{notificationId}` — Category, channel, deliveryStatus, relatedJourney, timestamp
- `journeys/{journeyId}` — Origin, destination, `routePath`, `lastLocation`, `status`, `shareWithGuardians`, `authorizedGuardianIds`
- `alerts/{alertId}` — AlertType (`SOS` | `DEVIATION`), `status` (`active` | `resolved`), `deliveries`, `location`

## 4. Google Maps, WhatsApp & SMS Integration

1. **Google Maps**: Set `GOOGLE_MAPS_API_KEY` in `.env` (or paste directly inside **Settings → Google Maps Platform Integration** in the UI) with Maps JavaScript API, Places API, Directions / Routes API, and Geocoding API enabled. Without a key, interactive street maps (Leaflet + OSRM) are used.
2. **WhatsApp Cloud API**: Set `WHATSAPP_CLOUD_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` in `.env` (or use `TWILIO_*`).
3. **Indian SMS Gateway**: Set `FAST2SMS_API_KEY` or `MSG91_AUTH_KEY` + `MSG91_TEMPLATE_ID` in `.env` (or use `TWILIO_SMS_FROM`).
4. Any unconfigured external service runs in a clearly labelled **Demo Mode** and never pretends real external messages were sent.

## 5. Local Run & Deployment

```bash
cd sheguard
npm install
npm test
npm start
```

Open `http://localhost:3000`.
- **Firebase Hosting + Backend**: Deploy `public/` via `firebase deploy --only hosting,firestore:rules` from `sheguard/firebase/`, and deploy `server.js` to Cloud Run / Render / Railway with `.env` secrets configured.
