import { describe, expect, it } from "vitest";
import { discoverQuery, NO_FILTERS } from "./discover";

describe("discover query", () => {
  it("sends a rounded point and only the filters that are on", () => {
    const query = discoverQuery({ lat: 15.490912, lng: 73.827849 }, "restaurant", { ...NO_FILTERS, veg: true }, 20);
    expect(query).toBe("/discover?lat=15.491&lng=73.828&category=restaurant&radius=20000&sort=recommended&offset=20&limit=20&veg=1");
  });
});
