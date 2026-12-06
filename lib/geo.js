const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Computes great-circle distance in meters between two { lat, lng } coordinates.
 */
function haversineMeters(a, b) {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Computes shortest distance in meters from point P to line segment AB
 * using a local tangent-plane projection centered near the segment.
 */
function pointToSegmentMeters(point, segStart, segEnd) {
  const refLatRad = toRadians((segStart.lat + segEnd.lat + point.lat) / 3);
  const metersPerDegLat = (Math.PI / 180) * EARTH_RADIUS_METERS;
  const metersPerDegLng = metersPerDegLat * Math.cos(refLatRad);

  const ax = 0;
  const ay = 0;
  const bx = (segEnd.lng - segStart.lng) * metersPerDegLng;
  const by = (segEnd.lat - segStart.lat) * metersPerDegLat;
  const px = (point.lng - segStart.lng) * metersPerDegLng;
  const py = (point.lat - segStart.lat) * metersPerDegLat;

  const segLenSq = bx * bx + by * by;
  if (segLenSq < 1e-6) {
    return Math.hypot(px - ax, py - ay);
  }

  const t = Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq));
  const closestX = ax + t * bx;
  const closestY = ay + t * by;
  return Math.hypot(px - closestX, py - closestY);
}

/**
 * Computes minimum distance in meters from a GPS coordinate to a planned route polyline.
 */
function minDistanceToRouteMeters(point, routePoints) {
  if (!point || typeof point.lat !== 'number' || typeof point.lng !== 'number') {
    throw new Error('Valid GPS point { lat, lng } is required');
  }
  if (!Array.isArray(routePoints) || routePoints.length === 0) {
    return 0;
  }
  if (routePoints.length === 1) {
    return haversineMeters(point, routePoints[0]);
  }

  let minMeters = Infinity;
  for (let i = 0; i < routePoints.length - 1; i += 1) {
    const dist = pointToSegmentMeters(point, routePoints[i], routePoints[i + 1]);
    if (dist < minMeters) {
      minMeters = dist;
    }
  }
  return Math.round(minMeters);
}

/**
 * Computes total route distance in meters and progress percentage (0..100)
 * of a GPS point projected onto the planned route polyline.
 */
function computeRouteProgress(point, routePoints) {
  if (!Array.isArray(routePoints) || routePoints.length < 2) {
    return { progressPercent: 0, totalMeters: 0, coveredMeters: 0, remainingMeters: 0 };
  }

  const segLengths = [];
  let totalMeters = 0;
  for (let i = 0; i < routePoints.length - 1; i += 1) {
    const len = haversineMeters(routePoints[i], routePoints[i + 1]);
    segLengths.push(len);
    totalMeters += len;
  }

  if (totalMeters < 1 || !point || typeof point.lat !== 'number' || typeof point.lng !== 'number') {
    return {
      progressPercent: 0,
      totalMeters: Math.round(totalMeters),
      coveredMeters: 0,
      remainingMeters: Math.round(totalMeters),
    };
  }

  let bestDist = Infinity;
  let bestCovered = 0;
  let cumulative = 0;

  for (let i = 0; i < routePoints.length - 1; i += 1) {
    const a = routePoints[i];
    const b = routePoints[i + 1];
    const dist = pointToSegmentMeters(point, a, b);

    const refLatRad = toRadians((a.lat + b.lat + point.lat) / 3);
    const mLat = (Math.PI / 180) * EARTH_RADIUS_METERS;
    const mLng = mLat * Math.cos(refLatRad);
    const bx = (b.lng - a.lng) * mLng;
    const by = (b.lat - a.lat) * mLat;
    const px = (point.lng - a.lng) * mLng;
    const py = (point.lat - a.lat) * mLat;
    const lenSq = bx * bx + by * by;
    const t = lenSq < 1e-6 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));

    if (dist < bestDist) {
      bestDist = dist;
      bestCovered = cumulative + segLengths[i] * t;
    }
    cumulative += segLengths[i];
  }

  const progressPercent = Math.max(0, Math.min(100, Math.round((bestCovered / totalMeters) * 100)));
  return {
    progressPercent,
    totalMeters: Math.round(totalMeters),
    coveredMeters: Math.round(bestCovered),
    remainingMeters: Math.max(0, Math.round(totalMeters - bestCovered)),
  };
}

module.exports = {
  haversineMeters,
  pointToSegmentMeters,
  minDistanceToRouteMeters,
  computeRouteProgress,
};
