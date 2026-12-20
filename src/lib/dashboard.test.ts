import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCollectionTrends, getIstTrendWindows } from "./dashboard";

test("getIstTrendWindows anchors month and 6-month windows in IST even near midnight", () => {
  // 2026-11-30T19:00:00Z is 2026-12-01 00:30:00 IST (Dec 1 in India, Nov 30 in UTC)
  const istDec1EarlyMorning = new Date("2026-11-30T19:00:00.000Z");
  const w = getIstTrendWindows(istDec1EarlyMorning);
  assert.equal(w.istYear, 2026);
  assert.equal(w.istMonth, 12);
  assert.equal(w.startOfMonth.toISOString(), "2026-11-30T18:30:00.000Z");
  assert.equal(w.sixMonthsAgo.toISOString(), "2026-06-30T18:30:00.000Z");
});

test("buildCollectionTrends formats week, month, and year labels strictly in IST", () => {
  // 2026-12-20 09:30 IST (Sunday)
  const today = new Date("2026-12-20T04:00:00.000Z");
  const trends = buildCollectionTrends({
    today,
    agg7Days: [{ _id: "2026-12-20", total: 4185 }],
    monthPayments: [
      // 2026-12-01 00:30 IST (still Nov 30 UTC) -> should count in Week 1, not Week 5
      { createdAt: "2026-11-30T19:00:00.000Z", amount: 5000 },
      // 2026-12-08 01:00 IST (Dec 7 UTC) -> should count in Week 2 (day 8), not Week 1
      { createdAt: "2026-12-07T19:30:00.000Z", amount: 3000 },
    ],
    aggMonths: [{ _id: "2026-12", total: 8000 }],
  });

  assert.equal(trends.week[6].label, "Sun");
  assert.equal(trends.week[6].amount, 4185);
  assert.equal(trends.month[0].amount, 5000);
  assert.equal(trends.month[1].amount, 3000);
  assert.equal(trends.year[5].label, "Dec");
  assert.equal(trends.year[5].amount, 8000);
});
