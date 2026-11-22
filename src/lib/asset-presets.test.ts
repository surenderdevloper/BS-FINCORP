import test from "node:test";
import assert from "node:assert/strict";
import { getAssetPreset, parseLoanTypesInput, ASSET_PRESETS } from "./asset-presets";

test("getAssetPreset defaults to two_wheeler for undefined or invalid ID", () => {
  const def = getAssetPreset();
  assert.equal(def.id, "two_wheeler");
  assert.ok(def.types.includes("2 Wheeler"));

  const invalid = getAssetPreset("unknown_preset");
  assert.equal(invalid.id, "two_wheeler");
});

test("getAssetPreset returns correct categories for business types", () => {
  const tractor = getAssetPreset("tractor_agri");
  assert.equal(tractor.id, "tractor_agri");
  assert.ok(tractor.types.includes("Tractor"));
  assert.ok(tractor.types.includes("Harvester"));

  const car = getAssetPreset("four_wheeler");
  assert.equal(car.id, "four_wheeler");
  assert.ok(car.types.includes("Car"));
  assert.ok(car.types.includes("SUV / Jeep"));

  const commercial = getAssetPreset("commercial");
  assert.equal(commercial.id, "commercial");
  assert.ok(commercial.types.includes("Truck / Lorry"));
});

test("parseLoanTypesInput parses comma and newline separated strings cleanly", () => {
  const parsed = parseLoanTypesInput("Car, Jeep, SUV, Tractor, Car");
  assert.deepEqual(parsed, ["Car", "Jeep", "SUV", "Tractor"]);

  const parsedLines = parseLoanTypesInput("Auto Rickshaw\nE-Rickshaw\nDelivery Van");
  assert.deepEqual(parsedLines, ["Auto Rickshaw", "E-Rickshaw", "Delivery Van"]);
});

test("parseLoanTypesInput accepts array and removes duplicates and empty strings", () => {
  const parsed = parseLoanTypesInput(["Tractor", "  Harvester  ", "", "Tractor"]);
  assert.deepEqual(parsed, ["Tractor", "Harvester"]);
});

test("all presets contain non-empty types", () => {
  for (const preset of ASSET_PRESETS) {
    assert.ok(preset.types.length > 0);
    assert.ok(preset.types.every((t) => typeof t === "string" && t.length > 0));
  }
});
