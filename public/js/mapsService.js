let mapsMode = 'leaflet';
let mapsLoadPromise = null;

export const DEMO_PRESETS = {
  'ddu-gkp-railway': {
    origin: { label: 'Deen Dayal Upadhyaya Gorakhpur University (DDU), Gorakhpur', lat: 26.7484, lng: 83.3812 },
    destination: { label: 'Gorakhpur Junction Railway Station, Gorakhpur', lat: 26.7598, lng: 83.3817 },
  },
  'ddu-nauka-vihar': {
    origin: { label: 'Deen Dayal Upadhyaya Gorakhpur University (DDU), Gorakhpur', lat: 26.7484, lng: 83.3812 },
    destination: { label: 'Nauka Vihar / Ramgarh Tal, Gorakhpur', lat: 26.7279, lng: 83.3924 },
  },
  'golghar-gorakhnath': {
    origin: { label: 'Golghar Market, Gorakhpur', lat: 26.7556, lng: 83.3688 },
    destination: { label: 'Gorakhnath Temple, Gorakhpur', lat: 26.7745, lng: 83.3578 },
  },
  'ddu-aiims-gkp': {
    origin: { label: 'Deen Dayal Upadhyaya Gorakhpur University (DDU), Gorakhpur', lat: 26.7484, lng: 83.3812 },
    destination: { label: 'AIIMS Gorakhpur, Kunraghat', lat: 26.7469, lng: 83.4281 },
  },
};

const KNOWN_DEMO_PLACES = [
  { match: 'indiranagar', label: 'Indiranagar Metro Station, Bengaluru', lat: 12.9784, lng: 77.6408 },
  { match: 'mg road', label: 'MG Road Boulevard, Bengaluru', lat: 12.9756, lng: 77.6066 },
  { match: 'koramangala', label: 'Koramangala 4th Block, Bengaluru', lat: 12.9352, lng: 77.6245 },
  { match: 'whitefield', label: 'Whitefield Tech Corridor, Bengaluru', lat: 12.9698, lng: 77.75 },
  { match: 'hsr', label: 'HSR Layout Sector 2, Bengaluru', lat: 12.9121, lng: 77.6446 },
  { match: 'andheri', label: 'Andheri West Station, Mumbai', lat: 19.1197, lng: 72.8464 },
  { match: 'bandra', label: 'Bandra Linking Road, Mumbai', lat: 19.0596, lng: 72.8295 },
  { match: 'connaught', label: 'Connaught Place, New Delhi', lat: 28.6315, lng: 77.2167 },
  { match: 'india gate', label: 'India Gate, New Delhi', lat: 28.6129, lng: 77.2295 },
  { match: 'deen dayal', label: 'Deen Dayal Upadhyaya Gorakhpur University (DDU), Gorakhpur', lat: 26.7484, lng: 83.3812 },
  { match: 'ddu', label: 'Deen Dayal Upadhyaya Gorakhpur University (DDU), Gorakhpur', lat: 26.7484, lng: 83.3812 },
  { match: 'gorakhpur university', label: 'Deen Dayal Upadhyaya Gorakhpur University (DDU), Gorakhpur', lat: 26.7484, lng: 83.3812 },
  { match: 'gorakhpur railway', label: 'Gorakhpur Junction Railway Station, Gorakhpur', lat: 26.7598, lng: 83.3817 },
  { match: 'gorakhpur junction', label: 'Gorakhpur Junction Railway Station, Gorakhpur', lat: 26.7598, lng: 83.3817 },
  { match: 'golghar', label: 'Golghar Market, Gorakhpur', lat: 26.7556, lng: 83.3688 },
  { match: 'gorakhnath', label: 'Gorakhnath Temple, Gorakhpur', lat: 26.7745, lng: 83.3578 },
  { match: 'nauka vihar', label: 'Nauka Vihar / Ramgarh Tal, Gorakhpur', lat: 26.7279, lng: 83.3924 },
  { match: 'ramgarh tal', label: 'Nauka Vihar / Ramgarh Tal, Gorakhpur', lat: 26.7279, lng: 83.3924 },
  { match: 'aiims gorakhpur', label: 'AIIMS Gorakhpur, Kunraghat', lat: 26.7469, lng: 83.4281 },
  { match: 'brd medical', label: 'BRD Medical College, Gorakhpur', lat: 26.8091, lng: 83.3852 },
  { match: 'city mall', label: 'City Mall, Park Road, Gorakhpur', lat: 26.7482, lng: 83.3746 },
];

export function getMapsMode() {
  return mapsMode;
}

export function buildGoogleMapsDirectionsUrl(origin, destination, currentLocation = null) {
  if (!origin || !destination) return 'https://maps.google.com';
  const orig = currentLocation
    ? `${currentLocation.lat},${currentLocation.lng}`
    : `${origin.lat},${origin.lng}`;
  const dest = `${destination.lat},${destination.lng}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(orig)}&destination=${encodeURIComponent(dest)}&travelmode=driving`;
}

export async function initMapsService(googleMapsConfig, forceReload = false) {
  if (!googleMapsConfig?.configured || !googleMapsConfig.apiKey) {
    mapsMode = window.L ? 'leaflet' : 'demo';
    return { mode: mapsMode };
  }

  if (forceReload) {
    mapsLoadPromise = null;
    document.querySelectorAll('script[data-sheguard-gmaps]').forEach((s) => s.remove());
  }

  if (!mapsLoadPromise) {
    mapsLoadPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.dataset.sheguardGmaps = '1';
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
        googleMapsConfig.apiKey
      )}&libraries=places`;
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.google?.maps) {
          mapsMode = 'live';
          resolve({ mode: 'live' });
        } else {
          mapsMode = window.L ? 'leaflet' : 'demo';
          resolve({ mode: mapsMode });
        }
      };
      script.onerror = () => {
        mapsMode = window.L ? 'leaflet' : 'demo';
        resolve({ mode: mapsMode });
      };
      document.head.appendChild(script);
    });
  }

  return mapsLoadPromise;
}

export function attachAutocomplete(inputEl, onPlaceSelected) {
  if (mapsMode !== 'live' || !window.google?.maps?.places || !inputEl) {
    return null;
  }

  const autocomplete = new window.google.maps.places.Autocomplete(inputEl, {
    fields: ['formatted_address', 'geometry', 'name'],
  });

  autocomplete.addListener('place_changed', () => {
    const place = autocomplete.getPlace();
    if (place?.geometry?.location) {
      onPlaceSelected({
        label: place.formatted_address || place.name || inputEl.value,
        lat: place.geometry.location.lat(),
        lng: place.geometry.location.lng(),
      });
    }
  });

  return autocomplete;
}

function hashOffset(str) {
  let h = 0;
  for (let i = 0; i < str.length; i += 1) {
    h = (h * 31 + str.charCodeAt(i)) % 10000;
  }
  return ((h % 100) - 50) * 0.0008;
}

export async function geocodeLocation(query, anchorCoords = null) {
  const trimmed = String(query || '').trim();
  if (!trimmed) throw new Error('Location text is required.');

  const coordMatch = trimmed.match(/^(?:gps\s*\(\s*)?(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)?$/i);
  if (coordMatch) {
    const lat = Number(coordMatch[1]);
    const lng = Number(coordMatch[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { label: trimmed, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }

  if (mapsMode === 'live' && window.google?.maps) {
    const geocoder = new window.google.maps.Geocoder();
    return new Promise((resolve, reject) => {
      geocoder.geocode({ address: trimmed }, (results, status) => {
        if (status === 'OK' && results?.[0]) {
          const loc = results[0].geometry.location;
          resolve({
            label: results[0].formatted_address || trimmed,
            lat: loc.lat(),
            lng: loc.lng(),
          });
        } else {
          reject(new Error(`Could not locate "${trimmed}" on Google Maps (${status}).`));
        }
      });
    });
  }

  const lower = trimmed.toLowerCase();
  const known = KNOWN_DEMO_PLACES.find((p) => lower.includes(p.match));
  if (known) {
    return { label: trimmed.length > 4 ? trimmed : known.label, lat: known.lat, lng: known.lng };
  }

  // Try Nominatim OpenStreetMap geocoding for real street lookups when Google key isn't set
  try {
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmed)}`
    );
    if (resp.ok) {
      const items = await resp.json();
      if (Array.isArray(items) && items[0]) {
        return {
          label: items[0].display_name.split(',').slice(0, 3).join(','),
          lat: Number(Number(items[0].lat).toFixed(6)),
          lng: Number(Number(items[0].lon).toFixed(6)),
        };
      }
    }
  } catch {
    // Fallback below
  }

  const baseLat = anchorCoords?.lat || 26.7484;
  const baseLng = anchorCoords?.lng || 83.3812;
  return {
    label: trimmed,
    lat: Number((baseLat + 0.018 + hashOffset(lower)).toFixed(6)),
    lng: Number((baseLng + 0.024 + hashOffset(`${lower}_lng`)).toFixed(6)),
  };
}

export async function reverseGeocode(lat, lng) {
  if (mapsMode === 'live' && window.google?.maps) {
    const geocoder = new window.google.maps.Geocoder();
    return new Promise((resolve) => {
      geocoder.geocode({ location: { lat, lng } }, (results, status) => {
        if (status === 'OK' && results?.[0]) {
          resolve(results[0].formatted_address);
        } else {
          resolve(`GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
        }
      });
    });
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const resp = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=16`,
      { signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      const addr = data?.address || {};
      const area = addr.neighbourhood || addr.suburb || addr.road || addr.village || addr.town || addr.city_district;
      const city = addr.city || addr.town || addr.state_district || addr.state;
      const parts = [area, city].filter(Boolean);
      if (parts.length) return parts.join(', ');
      if (data?.display_name) return data.display_name.split(',').slice(0, 3).join(',');
    }
  } catch {
    // Fallback below
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const resp = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lng)}&localityLanguage=en`,
      { signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      const parts = [data.locality || data.principalSubdivision, data.city].filter(Boolean);
      if (parts.length) return [...new Set(parts)].join(', ');
    }
  } catch {
    // Fallback below
  }

  return `GPS (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
}

export async function getApproximateNetworkLocation() {
  const providers = [
    async () => {
      const resp = await fetch('https://ipwho.is/');
      if (!resp.ok) return null;
      const d = await resp.json();
      if (d?.success === false || typeof d?.latitude !== 'number' || typeof d?.longitude !== 'number') return null;
      const label = [d.city, d.region].filter(Boolean).join(', ') || 'Current Area';
      return { lat: Number(d.latitude.toFixed(6)), lng: Number(d.longitude.toFixed(6)), accuracy: 2500, label };
    },
    async () => {
      const resp = await fetch('https://ipapi.co/json/');
      if (!resp.ok) return null;
      const d = await resp.json();
      if (typeof d?.latitude !== 'number' || typeof d?.longitude !== 'number') return null;
      const label = [d.city, d.region].filter(Boolean).join(', ') || 'Current Area';
      return { lat: Number(d.latitude.toFixed(6)), lng: Number(d.longitude.toFixed(6)), accuracy: 2500, label };
    },
  ];
  for (const fn of providers) {
    try {
      const res = await fn();
      if (res) return res;
    } catch {
      // Try next provider
    }
  }
  return null;
}

function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function buildDemoRouteVariant(origin, destination, curveAmp = 0.0022, skew = -0.7) {
  const steps = 14;
  const path = [];
  const dLat = destination.lat - origin.lat;
  const dLng = destination.lng - origin.lng;

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const curve = Math.sin(t * Math.PI) * curveAmp;
    path.push({
      lat: Number((origin.lat + dLat * t + curve).toFixed(6)),
      lng: Number((origin.lng + dLng * t + curve * skew).toFixed(6)),
    });
  }
  return path;
}

function measurePathKm(path) {
  let totalKm = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    totalKm += haversineKm(path[i], path[i + 1]);
  }
  return totalKm;
}

export async function computeAlternativeRoutes(origin, destination) {
  if (mapsMode === 'live' && window.google?.maps) {
    const directionsService = new window.google.maps.DirectionsService();
    return new Promise((resolve, reject) => {
      directionsService.route(
        {
          origin: { lat: origin.lat, lng: origin.lng },
          destination: { lat: destination.lat, lng: destination.lng },
          travelMode: window.google.maps.TravelMode.DRIVING,
          provideRouteAlternatives: true,
        },
        (result, status) => {
          if (status === 'OK' && result?.routes?.length) {
            const routes = result.routes.slice(0, 3).map((route, index) => {
              const leg = route.legs[0];
              const path = route.overview_path.map((pt) => ({
                lat: pt.lat(),
                lng: pt.lng(),
              }));
              return {
                id: `route_${index}`,
                label:
                  index === 0
                    ? `Recommended · ${route.summary || 'Main Corridor'}`
                    : `Alternative ${index} · ${route.summary || 'Alternate Path'}`,
                badge: index === 0 ? 'Recommended' : 'Alternative',
                path,
                distanceText: leg.distance?.text || '--',
                etaText: leg.duration?.text || '--',
                directionsResult: result,
              };
            });
            resolve(routes);
          } else {
            reject(new Error(`Unable to compute route (${status}).`));
          }
        }
      );
    });
  }

  // Real street-snapped routing via OSRM when Google Maps API key is not configured
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?alternatives=true&overview=full&geometries=geojson`;
    const resp = await fetch(osrmUrl);
    if (resp.ok) {
      const data = await resp.json();
      if (Array.isArray(data.routes) && data.routes.length > 0) {
        return data.routes.slice(0, 3).map((r, idx) => {
          const path = r.geometry.coordinates.map(([lng, lat]) => ({
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
          }));
          const km = (r.distance / 1000).toFixed(1);
          const mins = Math.max(2, Math.round(r.duration / 60));
          return {
            id: `route_${idx}`,
            label:
              idx === 0
                ? 'Recommended · Main Street Corridor'
                : `Alternative ${idx} · Alternate Road Path`,
            badge: idx === 0 ? 'Recommended' : 'Alternative',
            path,
            distanceText: `${km} km`,
            etaText: `${mins} min`,
            directionsResult: null,
          };
        });
      }
    }
  } catch {
    // Fallback below when offline
  }

  const variants = [
    { id: 'route_0', label: 'Recommended · Well-Lit Main Corridor', badge: 'Safest Route', amp: 0.0022, skew: -0.7, speedKmh: 26 },
    { id: 'route_1', label: 'Alternative 1 · Direct Arterial Avenue', badge: 'Fastest ETA', amp: -0.0014, skew: 0.5, speedKmh: 29 },
    { id: 'route_2', label: 'Alternative 2 · Commercial Transit Loop', badge: 'High Footfall', amp: 0.0042, skew: -0.9, speedKmh: 24 },
  ];

  return variants.map((v) => {
    const path = buildDemoRouteVariant(origin, destination, v.amp, v.skew);
    const totalKm = measurePathKm(path);
    const minutes = Math.max(4, Math.round((totalKm / v.speedKmh) * 60));
    return {
      id: v.id,
      label: v.label,
      badge: v.badge,
      path,
      distanceText: `${totalKm.toFixed(1)} km`,
      etaText: `${minutes} min`,
      directionsResult: null,
    };
  });
}

function clearLeaflet(containerEl) {
  if (containerEl._lmap) {
    containerEl._lmap.remove();
    containerEl._lmap = null;
    containerEl._lgroup = null;
  }
}

function clearGoogle(containerEl) {
  if (containerEl._gmap) {
    containerEl._gmap = null;
    containerEl._layers = null;
  }
}

/**
 * Renders live Google Maps (when API key is active) or real interactive Leaflet street tiles.
 */
export function renderRouteMap(containerEl, state) {
  if (!containerEl) return;

  const {
    origin,
    destination,
    routePath = [],
    alternativeRoutes = [],
    selectedRouteId = 'route_0',
    currentLocation = null,
    status = 'on_track',
  } = state;

  // 1. LIVE GOOGLE MAPS JS API
  if (mapsMode === 'live' && window.google?.maps) {
    clearLeaflet(containerEl);
    const center = currentLocation || origin || { lat: 12.9716, lng: 77.5946 };
    let map = containerEl._gmap;
    if (!map) {
      containerEl.innerHTML = '';
      map = new window.google.maps.Map(containerEl, {
        center,
        zoom: 14,
        mapTypeControl: true,
        streetViewControl: false,
        fullscreenControl: true,
      });
      containerEl._gmap = map;
      containerEl._layers = { altPolylines: [] };
    }

    const layers = containerEl._layers;
    if (layers.polyline) layers.polyline.setMap(null);
    if (Array.isArray(layers.altPolylines)) {
      layers.altPolylines.forEach((p) => p.setMap(null));
    }
    layers.altPolylines = [];
    if (layers.originMarker) layers.originMarker.setMap(null);
    if (layers.destMarker) layers.destMarker.setMap(null);
    if (layers.gpsMarker) layers.gpsMarker.setMap(null);

    const bounds = new window.google.maps.LatLngBounds();

    alternativeRoutes.forEach((alt) => {
      if (alt.id !== selectedRouteId && Array.isArray(alt.path) && alt.path.length >= 2) {
        const poly = new window.google.maps.Polyline({
          path: alt.path,
          geodesic: true,
          strokeColor: '#94A3B8',
          strokeOpacity: 0.7,
          strokeWeight: 4,
          map,
        });
        layers.altPolylines.push(poly);
      }
    });

    if (routePath.length >= 2) {
      layers.polyline = new window.google.maps.Polyline({
        path: routePath,
        geodesic: true,
        strokeColor: '#2563EB',
        strokeOpacity: 0.95,
        strokeWeight: 6,
        map,
      });
      routePath.forEach((p) => bounds.extend(p));
    }

    if (origin) {
      layers.originMarker = new window.google.maps.Marker({
        position: origin,
        map,
        title: `Start: ${origin.label || 'Origin'}`,
        label: 'A',
      });
      bounds.extend(origin);
    }

    if (destination) {
      layers.destMarker = new window.google.maps.Marker({
        position: destination,
        map,
        title: `Destination: ${destination.label || 'Destination'}`,
        label: 'B',
      });
      bounds.extend(destination);
    }

    if (currentLocation) {
      const dotColor =
        status === 'alert_sent' || status === 'awaiting_confirmation'
          ? '#FF7373'
          : status === 'deviation_detected'
          ? '#F2A54A'
          : '#2563EB';

      layers.gpsMarker = new window.google.maps.Marker({
        position: currentLocation,
        map,
        title: 'Current GPS Location',
        icon: {
          path: window.google.maps.SymbolPath.CIRCLE,
          scale: 10,
          fillColor: dotColor,
          fillOpacity: 1,
          strokeColor: '#FFFFFF',
          strokeWeight: 3,
        },
      });
      bounds.extend(currentLocation);
    }

    if (!bounds.isEmpty()) {
      map.fitBounds(bounds, 52);
    }
    return;
  }

  // 2. INTERACTIVE STREET MAP (LEAFLET) WHEN GOOGLE MAPS API KEY IS NOT CONFIGURED
  clearGoogle(containerEl);
  if (window.L) {
    const defaultCenter = currentLocation || origin || { lat: 12.9784, lng: 77.6408 };
    let lmap = containerEl._lmap;
    if (!lmap) {
      containerEl.innerHTML = '';
      lmap = window.L.map(containerEl, { zoomControl: true }).setView(
        [defaultCenter.lat, defaultCenter.lng],
        13
      );
      window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(lmap);
      containerEl._lmap = lmap;
      containerEl._lgroup = window.L.layerGroup().addTo(lmap);
    }

    const group = containerEl._lgroup;
    group.clearLayers();
    const boundsPts = [];

    alternativeRoutes.forEach((alt) => {
      if (alt.id !== selectedRouteId && Array.isArray(alt.path) && alt.path.length >= 2) {
        const latlngs = alt.path.map((p) => [p.lat, p.lng]);
        window.L.polyline(latlngs, {
          color: '#94A3B8',
          weight: 4,
          dashArray: '7, 7',
          opacity: 0.75,
        }).addTo(group);
        boundsPts.push(...latlngs);
      }
    });

    if (routePath.length >= 2) {
      const latlngs = routePath.map((p) => [p.lat, p.lng]);
      window.L.polyline(latlngs, { color: '#2563EB', weight: 6, opacity: 0.92 }).addTo(group);
      boundsPts.push(...latlngs);
    }

    if (origin) {
      window.L.circleMarker([origin.lat, origin.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#7967EF',
        fillOpacity: 1,
      })
        .bindPopup(`Start: ${origin.label || 'Origin'}`)
        .addTo(group);
      boundsPts.push([origin.lat, origin.lng]);
    }

    if (destination) {
      window.L.circleMarker([destination.lat, destination.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#FF7373',
        fillOpacity: 1,
      })
        .bindPopup(`Destination: ${destination.label || 'Destination'}`)
        .addTo(group);
      boundsPts.push([destination.lat, destination.lng]);
    }

    if (currentLocation) {
      const gpsColor =
        status === 'alert_sent' || status === 'awaiting_confirmation'
          ? '#FF7373'
          : status === 'deviation_detected'
          ? '#F2A54A'
          : '#2563EB';

      window.L.circleMarker([currentLocation.lat, currentLocation.lng], {
        radius: 17,
        color: gpsColor,
        weight: 0,
        fillColor: gpsColor,
        fillOpacity: 0.22,
      }).addTo(group);

      window.L.circleMarker([currentLocation.lat, currentLocation.lng], {
        radius: 8,
        color: '#FFFFFF',
        weight: 3,
        fillColor: gpsColor,
        fillOpacity: 1,
      })
        .bindPopup('Live GPS Location')
        .addTo(group);
      boundsPts.push([currentLocation.lat, currentLocation.lng]);
    }

    lmap.invalidateSize();
    if (boundsPts.length >= 2) {
      lmap.fitBounds(boundsPts, { padding: [36, 36] });
    } else if (boundsPts.length === 1) {
      lmap.setView(boundsPts[0], 14);
    }
    return;
  }

  // Fallback empty state
  containerEl.innerHTML = `
    <div class="map-empty-state">
      <div class="map-empty-icon">Map</div>
      <p><strong>Map Ready</strong></p>
      <p>Enter locations or select a quick demo route to preview.</p>
    </div>
  `;
}
