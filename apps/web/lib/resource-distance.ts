import type { Resource, ResourceCoordinates } from "./safety-plan";

const EARTH_RADIUS_KM = 6371;
const RADIANS_PER_DEGREE = Math.PI / 180;

function distanceKm(
  from: ResourceCoordinates,
  to: ResourceCoordinates,
): number {
  const lat1 = from.latitude * RADIANS_PER_DEGREE;
  const lat2 = to.latitude * RADIANS_PER_DEGREE;
  const deltaLon = (to.longitude - from.longitude) * RADIANS_PER_DEGREE;
  const haversine =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  // Rounding can push the haversine just above one for antipodal points.
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function orderByDistance(
  resources: Resource[],
  origin: ResourceCoordinates | null,
) {
  const rows = resources.map((resource) => ({
    resource,
    distanceKm:
      origin && resource.coordinates
        ? distanceKm(origin, resource.coordinates)
        : null,
  }));
  if (origin) {
    rows.sort((a, b) => {
      if (a.distanceKm === b.distanceKm) return 0;
      if (a.distanceKm === null) return 1;
      if (b.distanceKm === null) return -1;
      return a.distanceKm - b.distanceKm;
    });
  }
  return rows;
}
