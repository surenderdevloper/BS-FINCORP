import { test } from "node:test";
import assert from "node:assert/strict";
import { startOfToday, isoDateIST } from "./dates";

test("startOfToday aligns with the IST business day even between 12:00 AM and 5:30 AM IST", () => {
  // 2026-12-03T19:00:00Z is 2026-12-04 00:30:00 IST (still Dec 3 in UTC).
  const earlyMorningIst = new Date("2026-12-03T19:00:00.000Z");
  assert.equal(isoDateIST(earlyMorningIst), "2026-12-04");
  assert.equal(startOfToday(earlyMorningIst).toISOString(), "2026-12-04T00:00:00.000Z");

  // 2026-12-04T18:29:59Z is 2026-12-04 23:59:59 IST.
  const lateNightIst = new Date("2026-12-04T18:29:59.000Z");
  assert.equal(isoDateIST(lateNightIst), "2026-12-04");
  assert.equal(startOfToday(lateNightIst).toISOString(), "2026-12-04T00:00:00.000Z");

  // 2026-12-04T18:30:00Z is 2026-12-05 00:00:00 IST.
  const nextMidnightIst = new Date("2026-12-04T18:30:00.000Z");
  assert.equal(isoDateIST(nextMidnightIst), "2026-12-05");
  assert.equal(startOfToday(nextMidnightIst).toISOString(), "2026-12-05T00:00:00.000Z");
});
