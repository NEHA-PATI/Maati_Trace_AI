import { describe, expect, it } from "vitest";
import { parseLocationInput } from "./locationInput";

describe("parseLocationInput", () => {
  it("extracts coordinates from Google Maps q links", () => {
    expect(parseLocationInput("https://maps.google.com/?q=20.467312,86.222403&entry=gps")).toMatchObject({ latitude: 20.467312, longitude: 86.222403, source: "google_maps" });
  });

  it("accepts raw coordinate separators", () => {
    expect(parseLocationInput("20.467312; 86.222403")).toMatchObject({ latitude: 20.467312, longitude: 86.222403 });
  });

  it("returns a search query for place names", () => {
    expect(parseLocationInput("Kendrapara Odisha")).toMatchObject({ query: "Kendrapara Odisha", source: "search" });
  });

  it("rejects out-of-range coordinate pairs", () => {
    expect(parseLocationInput("120, 200")).toBeNull();
  });
});
