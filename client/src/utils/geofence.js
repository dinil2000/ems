// ========================================================================
// Keltron Kannur Plant Geofencing & Haversine Distance Utilities
// ========================================================================

export const KELTRON_KANNUR_GEOFENCE = {
  latitude: 11.983878,
  longitude: 75.374253,
  radius: 500, // 500 meters plant boundary
  exitRadius: 650, // 650 meters departure perimeter
  name: 'Keltron Component Complex Limited (Kannur Plant)',
};

/**
 * Calculates straight-line distance in meters between coordinates and Keltron Kannur Plant using Haversine formula.
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @returns {number} Distance in meters (rounded)
 */
export const calculateDistanceToKeltron = (lat, lng) => {
  if (!lat || !lng) return Infinity;
  const R = 6371e3; // Earth's radius in meters
  const dLat = ((lat - KELTRON_KANNUR_GEOFENCE.latitude) * Math.PI) / 180;
  const dLon = ((lng - KELTRON_KANNUR_GEOFENCE.longitude) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((KELTRON_KANNUR_GEOFENCE.latitude * Math.PI) / 180) *
      Math.cos((lat * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
};

export const isWithinKeltronGeofence = (lat, lng, radius = KELTRON_KANNUR_GEOFENCE.radius) => {
  return calculateDistanceToKeltron(lat, lng) <= radius;
};
