/**
 * Night-lights electrification estimate.
 *
 * Uses NASA GIBS WMTS tiles (VIIRS Day/Night Band gap-filled radiance) to
 * estimate how close a parcel is to electrified areas. Night lights are a
 * proxy for populated/electrified areas — NOT a measure of grid distance.
 *
 * Tile source: https://gibs.earthdata.nasa.gov (free, no auth)
 * Layer: VIIRS_SNPP_GapFilled_BRDF_Corrected_DayNightBand_Radiance
 * Max zoom: 8 (~600 m/px at the equator)
 */
const https = require('https');
const { PNG } = require('pngjs');

const LAYER = 'VIIRS_SNPP_GapFilled_BRDF_Corrected_DayNightBand_Radiance';
const TILE_Z = 8;
const TILE_PX = 256;
const MOSAIC = 3; // fetch NxN tiles around the point
const BRIGHT_THRESHOLD = 70; // grayscale DN considered "lit" (background glow is ~16-63)
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const cache = new Map();

function tileUrl(x, y) {
  return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${LAYER}/default/default/GoogleMapsCompatible_Level8/${TILE_Z}/${y}/${x}.png`;
}

function lonLatToTile(lng, lat, z) {
  const n = Math.pow(2, z);
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

function fetchTile(x, y) {
  return new Promise((resolve, reject) => {
    const req = https.get(tileUrl(x, y), { timeout: 20000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`GIBS tile ${x}/${y} returned ${res.statusCode}`));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => { req.destroy(new Error('GIBS tile request timed out')); });
    req.on('error', reject);
  });
}

// Two-pass chamfer distance transform (in pixel units) to nearest lit pixel.
function distanceToNearestLit(gray, w, h, threshold) {
  const INF = 1e9;
  const dist = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) dist[i] = gray[i] >= threshold ? 0 : INF;

  // forward pass
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x > 0) dist[i] = Math.min(dist[i], dist[i - 1] + 1);
      if (y > 0) {
        dist[i] = Math.min(dist[i], dist[i - w] + 1);
        if (x > 0) dist[i] = Math.min(dist[i], dist[i - w - 1] + 1.4142);
        if (x < w - 1) dist[i] = Math.min(dist[i], dist[i - w + 1] + 1.4142);
      }
    }
  }
  // backward pass
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x < w - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1);
      if (y < h - 1) {
        dist[i] = Math.min(dist[i], dist[i + w] + 1);
        if (x < w - 1) dist[i] = Math.min(dist[i], dist[i + w + 1] + 1.4142);
        if (x > 0) dist[i] = Math.min(dist[i], dist[i + w - 1] + 1.4142);
      }
    }
  }
  return dist;
}

function classify(localMean, distanceKm) {
  // localMean: mean luminance in ~7km window (background glow ~30);
  // distanceKm: distance to nearest lit pixel (>70 DN)
  if (localMean >= 120) {
    return { label: 'Electrified area', level: 'high', description: 'Strong night lights at the parcel — within or adjacent to an electrified settlement.' };
  }
  if (localMean >= 55 || (distanceKm != null && distanceKm <= 5)) {
    return { label: 'Near electrified area', level: 'medium', description: 'Dim or nearby night lights — the parcel is close to an electrified area but may be on the edge of coverage.' };
  }
  if (distanceKm != null && distanceKm <= 25) {
    return { label: 'Some distance from lights', level: 'low-medium', description: 'No local lights detected, but lit areas exist within ~25 km — grid extension may be feasible.' };
  }
  return { label: 'Remote / off-grid likely', level: 'low', description: 'No night lights detected within range — the area appears unlit, consistent with limited or no grid access.' };
}

/**
 * Estimate electrification around a point.
 * Returns { localRadiance, distanceToLightKm, classification, ... } or null on failure.
 */
async function estimateElectrification(lat, lng) {
  const cacheKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;

  const { x: cx, y: cy } = lonLatToTile(lng, lat, TILE_Z);
  const half = Math.floor(MOSAIC / 2);

  // Fetch NxN mosaic centered on the point's tile
  const tiles = [];
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      tiles.push(fetchTile(cx + dx, cy + dy).catch(() => null));
    }
  }
  const buffers = await Promise.all(tiles);
  const size = MOSAIC * TILE_PX;
  const gray = new Uint8Array(size * size);
  let filled = 0;

  let idx = 0;
  for (let ty = 0; ty < MOSAIC; ty++) {
    for (let tx = 0; tx < MOSAIC; tx++, idx++) {
      const buf = buffers[idx];
      if (!buf) continue;
      try {
        const png = PNG.sync.read(buf);
        for (let y = 0; y < TILE_PX; y++) {
          for (let x = 0; x < TILE_PX; x++) {
            const si = (y * png.width + x) << 2;
            const di = ((ty * TILE_PX + y) * size) + (tx * TILE_PX + x);
            // luminance of RGB (tiles are grayscale but be safe)
            gray[di] = Math.round(0.299 * png.data[si] + 0.587 * png.data[si + 1] + 0.114 * png.data[si + 2]);
          }
        }
        filled++;
      } catch (_) { /* skip undecodable tile */ }
    }
  }
  if (!filled) return null;

  // Point pixel position within mosaic
  // Fractional position inside center tile:
  const n = Math.pow(2, TILE_Z);
  const fx = (((lng + 180) / 360) * n) % 1;
  const latRad = (lat * Math.PI) / 180;
  const fy = (((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n) % 1;
  const px = half * TILE_PX + Math.floor(fx * TILE_PX);
  const py = half * TILE_PX + Math.floor(fy * TILE_PX);

  // Local mean in ~5px radius (~3 km)
  const R = 5;
  let sum = 0, cnt = 0;
  for (let y = Math.max(0, py - R); y <= Math.min(size - 1, py + R); y++) {
    for (let x = Math.max(0, px - R); x <= Math.min(size - 1, px + R); x++) {
      sum += gray[y * size + x];
      cnt++;
    }
  }
  const localMean = cnt ? sum / cnt : 0;

  // Distance to nearest lit pixel
  const distPx = distanceToNearestLit(gray, size, size, BRIGHT_THRESHOLD)[py * size + px];
  // meters per pixel at z8, adjusted for latitude
  const mPerPx = (156543.03 * Math.cos(latRad)) / Math.pow(2, TILE_Z);
  const distanceKm = distPx >= 1e8 ? null : parseFloat(((distPx * mPerPx) / 1000).toFixed(1));

  const classification = classify(localMean, distanceKm);
  const data = {
    lat, lng,
    source: 'NASA GIBS — VIIRS Day/Night Band (night lights proxy)',
    localLightLevel: parseFloat(localMean.toFixed(1)),
    distanceToLightKm: distanceKm,
    classification,
    note: 'Night lights indicate populated/electrified areas — an approximation, not a survey of grid infrastructure.',
  };
  cache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

module.exports = { estimateElectrification };
