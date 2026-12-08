const assert = require('node:assert/strict');
const {
  minDistanceToRouteMeters,
  haversineMeters,
  computeRouteProgress,
} = require('../lib/geo');
const { createSheguardServer } = require('../server');

async function runTests() {
  // 1. Geo unit tests
  const start = { lat: 12.9784, lng: 77.6408 };
  const mid = { lat: 12.977, lng: 77.6237 };
  const end = { lat: 12.9756, lng: 77.6066 };
  const routePath = [start, mid, end];

  const onRouteDist = minDistanceToRouteMeters(mid, routePath);
  assert.ok(onRouteDist < 5, `Expected on-route distance < 5m, got ${onRouteDist}`);

  const offRouteDist = minDistanceToRouteMeters({ lat: 12.982, lng: 77.6237 }, routePath);
  assert.ok(offRouteDist > 400, `Expected off-route distance > 400m, got ${offRouteDist}`);

  const pairDist = haversineMeters(start, end);
  assert.ok(pairDist > 3000 && pairDist < 4500, `Expected ~3.7km, got ${pairDist}`);

  const midProgress = computeRouteProgress(mid, routePath);
  assert.ok(
    midProgress.progressPercent >= 45 && midProgress.progressPercent <= 55,
    `Expected ~50% progress at midpoint, got ${midProgress.progressPercent}`
  );

  // 2. Express + WebSocket integration tests
  const server = createSheguardServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const config = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
    assert.equal(config.monitoring.deviationThresholdMeters, 100);
    assert.equal(typeof config.monitoring.maxGpsAccuracyMeters, 'number');

    // Auth signup, profile update, OTP, and role verification
    const uniqueEmail = `ananya_${Date.now()}@sheguard.app`;
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ananya Verma',
        email: uniqueEmail,
        phone: '+91 9811122233',
        password: 'TestPassword123',
        role: 'user',
      }),
    }).then((r) => r.json());
    assert.ok(signupRes.token, 'Expected auth token');
    assert.equal(signupRes.user.role, 'user');
    assert.ok(signupRes.user.pairingCode.startsWith('SG-'));

    const profRes = await fetch(`${baseUrl}/api/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupRes.token}`,
      },
      body: JSON.stringify({ name: 'Ananya V.' }),
    }).then((r) => r.json());
    assert.equal(profRes.user.name, 'Ananya V.');

    // Add & verify trusted contact
    const addContact = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupRes.token}`,
      },
      body: JSON.stringify({
        name: 'Meera',
        phone: '+91 9876543210',
        priority: 'Primary',
      }),
    }).then((r) => r.json());
    assert.equal(addContact.contact.verified, false);

    const verifyContact = await fetch(`${baseUrl}/api/contacts/${addContact.contact.id}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signupRes.token}` },
    }).then((r) => r.json());
    assert.equal(verifyContact.contact.verified, true);

    // OTP request & verify
    const otpReq = await fetch(`${baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: uniqueEmail, purpose: 'verification' }),
    }).then((r) => r.json());
    assert.equal(otpReq.ok, true);
    assert.equal(otpReq.demoOtp.length, 6);

    const otpVerify = await fetch(`${baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: uniqueEmail, code: otpReq.demoOtp }),
    }).then((r) => r.json());
    assert.equal(otpVerify.verified, true);

    // Guardian login & linking
    const guardianLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'guardian@sheguard.app', password: 'Password123!' }),
    }).then((r) => r.json());
    assert.equal(guardianLogin.user.role, 'parent');

    const linkRes = await fetch(`${baseUrl}/api/guardian/link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guardianLogin.token}`,
      },
      body: JSON.stringify({ pairingCode: signupRes.user.pairingCode }),
    }).then((r) => r.json());
    assert.equal(linkRes.ok, true);

    // Start journey
    const startRes = await fetch(`${baseUrl}/api/journeys/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupRes.token}`,
      },
      body: JSON.stringify({
        userName: 'Ananya V.',
        origin: { label: 'Indiranagar', ...start },
        destination: { label: 'MG Road', ...end },
        routePath,
        notifyContactsOnStart: true,
        contacts: [verifyContact.contact],
      }),
    }).then((r) => r.json());

    const jId = startRes.journey.id;
    assert.equal(startRes.journey.status, 'on_track');

    // Authorized live location GET
    const liveLocGet = await fetch(`${baseUrl}/api/journeys/${jId}/location`, {
      headers: { Authorization: `Bearer ${guardianLogin.token}` },
    }).then((r) => r.json());
    assert.equal(liveLocGet.journeyId, jId);

    // Low GPS accuracy reading must be ignored to prevent false deviation alerts
    const noisyGps = await fetch(`${baseUrl}/api/journeys/${jId}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 12.99, lng: 77.65, accuracy: 240 }),
    }).then((r) => r.json());
    assert.equal(noisyGps.ignoredLowAccuracy, true);
    assert.equal(noisyGps.status, 'on_track');

    // On-route GPS update & ~80m minor drift (within 100m threshold)
    const loc1 = await fetch(`${baseUrl}/api/journeys/${jId}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...mid, accuracy: 12 }),
    }).then((r) => r.json());
    assert.equal(loc1.status, 'on_track');
    assert.ok(loc1.progressPercent >= 45);

    const minorDrift = await fetch(`${baseUrl}/api/journeys/${jId}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 12.9777, lng: 77.6237, accuracy: 12 }),
    }).then((r) => r.json());
    assert.ok(minorDrift.distanceFromRouteMeters <= 100);
    assert.equal(minorDrift.status, 'on_track');

    // 3 persistent off-route updates (> 100m, ~135m north of route)
    for (let i = 1; i <= 3; i += 1) {
      const offRes = await fetch(`${baseUrl}/api/journeys/${jId}/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: 12.9783, lng: 77.6237, accuracy: 12 }),
      }).then((r) => r.json());
      assert.ok(offRes.distanceFromRouteMeters > 100, `Expected >100m, got ${offRes.distanceFromRouteMeters}`);

      if (i < 3) {
        assert.equal(offRes.status, 'deviation_detected');
        assert.equal(offRes.requiresConfirmation, false);
      } else {
        assert.equal(offRes.status, 'awaiting_confirmation');
        assert.equal(offRes.requiresConfirmation, true);
        assert.ok(offRes.autoWhatsappAlert, 'Expected automatic WhatsApp alert on path change');
        const waDeliv = offRes.autoWhatsappAlert.deliveries.find((d) => d.channel.includes('WhatsApp'));
        assert.ok(waDeliv, 'Expected WhatsApp delivery entry');
        assert.ok(waDeliv.whatsappUrl.startsWith('https://wa.me/'), 'Expected clickable WhatsApp share link');
      }
    }

    // Confirm safe route change
    const confirmSafe = await fetch(`${baseUrl}/api/journeys/${jId}/confirm-deviation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'safe' }),
    }).then((r) => r.json());
    assert.equal(confirmSafe.journey.status, 'on_track');

    // Manual SOS dispatch + false alarm resolution
    const sosRes = await fetch(`${baseUrl}/api/alerts/sos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupRes.token}`,
      },
      body: JSON.stringify({
        journeyId: jId,
        userName: 'Ananya V.',
        location: { lat: 12.983, lng: 77.6237, address: 'Test Point' },
        contacts: [verifyContact.contact],
      }),
    }).then((r) => r.json());
    assert.equal(sosRes.alert.alertType, 'SOS');
    assert.equal(sosRes.alert.status, 'active');
    assert.equal(sosRes.alert.deliveries.length, 3); // SMS + WhatsApp + Push

    const resolveRes = await fetch(`${baseUrl}/api/alerts/${sosRes.alert.id}/resolve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupRes.token}`,
      },
      body: JSON.stringify({ resolutionNote: 'False alarm — I am safe.' }),
    }).then((r) => r.json());
    assert.equal(resolveRes.ok, true);
    assert.equal(resolveRes.alert.status, 'resolved');

    // Privacy check: disabling live sharing blocks guardian location access
    await fetch(`${baseUrl}/api/privacy`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupRes.token}`,
      },
      body: JSON.stringify({ liveSharingEnabled: false }),
    });
    const blockedLoc = await fetch(`${baseUrl}/api/journeys/${jId}/location`, {
      headers: { Authorization: `Bearer ${guardianLogin.token}` },
    });
    assert.equal(blockedLoc.status, 403);

    // Quick Safe Ride vehicle number update & inclusion in WhatsApp/SOS alerts
    const vehRes = await fetch(`${baseUrl}/api/journeys/${jId}/vehicle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rideProvider: 'Ola', vehicleNumber: 'KA 05 MN 4821' }),
    }).then((r) => r.json());
    assert.equal(vehRes.journey.rideProvider, 'Ola');
    assert.equal(vehRes.journey.vehicleNumber, 'KA 05 MN 4821');

    const rideSos = await fetch(`${baseUrl}/api/alerts/sos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signupRes.token}`,
      },
      body: JSON.stringify({
        journeyId: jId,
        userName: 'Ananya V.',
        location: { lat: 12.983, lng: 77.6237, address: 'Test Point' },
        contacts: [verifyContact.contact],
      }),
    }).then((r) => r.json());
    assert.ok(rideSos.alert.messageBody.includes('Ride: Ola'));
    assert.ok(rideSos.alert.messageBody.includes('Vehicle No: KA 05 MN 4821'));

    // Stop journey
    const stopRes = await fetch(`${baseUrl}/api/journeys/${jId}/stop`, {
      method: 'POST',
    }).then((r) => r.json());
    assert.equal(stopRes.journey.status, 'completed');

    console.log('All SHEGUARD geo, GPS accuracy, privacy, SOS resolution, guardian, and route monitoring tests passed!');
  } finally {
    server.close();
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
