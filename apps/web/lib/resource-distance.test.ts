import { describe, expect, it } from "vitest";
import { ResourcesSchema, type Resource } from "./safety-plan";
import { orderByDistance } from "./resource-distance";

const place: Resource = {
  id: "af981d3e-e0ec-45fa-b455-dcbee37a1349",
  name: "Community hall",
  category: "Shelter",
  address: "Hill Road",
  phone: "",
  notes: "",
  availability: "Unknown",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("resource directory coordinates", () => {
  it("round-trips old address-only records and pins on the equator or date line", () => {
    const places = [
      place,
      { ...place, coordinates: { latitude: 0, longitude: -180 } },
    ];
    expect(ResourcesSchema.parse(JSON.parse(JSON.stringify(places)))).toEqual(
      places,
    );
  });

  it.each([
    { latitude: 91, longitude: 0 },
    { latitude: 0, longitude: -181 },
    { latitude: 1 },
    { latitude: "", longitude: 0 },
    { latitude: 0, longitude: Infinity },
  ])("rejects a malformed pin on import: %o", (coordinates) => {
    expect(ResourcesSchema.safeParse([{ ...place, coordinates }]).success).toBe(
      false,
    );
  });

  it("ranks across the date line, keeps ties stable and lists unpinned places last", () => {
    const origin = { latitude: 0, longitude: 179.9 };
    const places = [
      place,
      { ...place, name: "Far", coordinates: { latitude: 0, longitude: 0 } },
      {
        ...place,
        name: "Across the date line",
        coordinates: { latitude: 0, longitude: -179.9 },
      },
      { ...place, name: "Here", coordinates: origin },
      { ...place, name: "Also here", coordinates: origin },
    ];
    const ranked = orderByDistance(places, origin);
    expect(ranked.map(({ resource }) => resource.name)).toEqual([
      "Here",
      "Also here",
      "Across the date line",
      "Far",
      "Community hall",
    ]);
    expect(ranked[0].distanceKm).toBe(0);
    expect(ranked[2].distanceKm).toBeCloseTo(22.24, 2);
    expect(ranked[4].distanceKm).toBeNull();
    expect(orderByDistance(places, null)).toEqual(
      places.map((resource) => ({ resource, distanceKm: null })),
    );
    expect(places[0]).toBe(place);
  });

  it("returns a finite distance for antipodal locations", () => {
    const antipode = {
      ...place,
      coordinates: { latitude: -48, longitude: -178 },
    };
    const [result] = orderByDistance([antipode], {
      latitude: 48,
      longitude: 2,
    });
    expect(result.distanceKm).toBeCloseTo(20015, 0);
  });
});
