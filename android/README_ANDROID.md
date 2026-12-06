# SHEGUARD Android Companion App

Kotlin + Jetpack Compose companion application integrated with the SHEGUARD Node.js backend (`sheguard/server.js`).

## Features Included
- **Foreground Location Service** (`LocationTrackingService.kt`): Uses Google Play Services `FusedLocationProviderClient` to stream high-accuracy GPS updates every 5 seconds to `POST /api/journeys/{id}/location` and battery/device health to `POST /api/android/telemetry`.
- **Google Maps Compose View** (`MainActivity.kt`): Renders the planned route polyline in blue (`#2563EB`), live GPS marker, and destination pin.
- **Route Deviation Confirmation Dialog**: Listens to backend `requiresConfirmation` state via `LocalBroadcast` / intent broadcast and prompts the traveler before escalating to SMS/WhatsApp.
- **One-Tap SOS**: Calls `POST /api/alerts/sos` with live GPS coordinates.

## Setup in Android Studio
1. Open `sheguard/android` in Android Studio Ladybug+ (JDK 17).
2. Add your Google Maps API key to `local.properties`:
   ```properties
   MAPS_API_KEY=your_google_maps_api_key
   ```
3. Ensure the Node.js backend is running on port `3000` (`npm start` in `sheguard/`).
   - Emulator connects automatically via `http://10.0.2.2:3000/`.
   - Physical devices can update `SHEGUARD_BASE_URL` in `app/build.gradle.kts` to their LAN IP.
