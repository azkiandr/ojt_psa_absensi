export interface GeoPoint {
  lat: number;
  lng: number;
}

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Jarak dua koordinat dalam meter memakai formula Haversine. */
export function distanceInMeters(from: GeoPoint, to: GeoPoint): number {
  const earthRadius = 6_371_000;
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLng / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isWithinRadius(from: GeoPoint, to: GeoPoint, radiusMeters: number): boolean {
  return distanceInMeters(from, to) <= radiusMeters;
}
