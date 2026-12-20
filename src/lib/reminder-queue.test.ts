import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOverdueQueueItems, buildUpcomingQueueItems } from "./reminder-queue";
import type { OverdueRow, ReminderRow } from "@/types";

const makeReminder = (over: Partial<ReminderRow> = {}): ReminderRow => ({
  emiId: over.emiId ?? "e1",
  emiNo: over.emiNo ?? 1,
  customerId: over.customerId ?? "c1",
  customerName: over.customerName ?? "Mohan Lal Bawri",
  mobile: over.mobile ?? "7229863245",
  loanNo: over.loanNo ?? "GFM-0076",
  vehicle: over.vehicle ?? "HERO",
  dueDate: over.dueDate ?? "2026-12-20T00:00:00.000Z",
  amount: over.amount ?? 4185,
  daysLeft: over.daysLeft ?? 0,
});

const makeOverdue = (over: Partial<OverdueRow> = {}): OverdueRow => ({
  emiId: over.emiId ?? "o1",
  customerId: over.customerId ?? "c2",
  customerName: over.customerName ?? "Jaspal Singh",
  mobile: over.mobile ?? "8789097500",
  loanNo: over.loanNo ?? "GFM-0033",
  vehicle: over.vehicle ?? "HERO",
  dueDate: over.dueDate ?? "2026-11-15T00:00:00.000Z",
  amount: over.amount ?? 2525,
  daysLate: over.daysLate ?? 35,
  penalty: over.penalty ?? 350,
});

test("buildUpcomingQueueItems includes all live reminders dynamically and supports Due Today filter", () => {
  const reminders: ReminderRow[] = [
    makeReminder({ emiId: "e1", loanNo: "GFM-0076", daysLeft: 0 }),
    makeReminder({ emiId: "e2", loanNo: "GFM-0041", customerName: "Indraj Odd", dueDate: "2026-12-25T00:00:00.000Z", daysLeft: 5 }),
    ...Array.from({ length: 14 }, (_, i) =>
      makeReminder({ emiId: `x${i}`, loanNo: `GFM-${100 + i}`, daysLeft: 0 })
    ),
  ];

  const all = buildUpcomingQueueItems({ reminders, brandingName: "BS FINCORP" });
  assert.equal(all.length, 16);
  assert.match(all[0].waMessage, /Mohan Lal Bawri/);
  assert.match(all[0].waMessage, /GFM-0076/);
  assert.match(all[0].smsMessage, /₹4,185/);

  const todayOnly = buildUpcomingQueueItems({ reminders, onlyDueToday: true, brandingName: "BS FINCORP" });
  assert.equal(todayOnly.length, 15);
  assert.ok(todayOnly.every((item) => item.daysOffset === 0));
});

test("buildOverdueQueueItems groups multiple overdue EMIs per loan into one consolidated reminder", () => {
  const rows: OverdueRow[] = [
    makeOverdue({ emiId: "j1", loanNo: "GFM-0033", dueDate: "2026-10-15T00:00:00.000Z", amount: 2525, daysLate: 66, penalty: 600 }),
    makeOverdue({ emiId: "j2", loanNo: "GFM-0033", dueDate: "2026-11-15T00:00:00.000Z", amount: 2525, daysLate: 35, penalty: 300 }),
    makeOverdue({ emiId: "r1", loanNo: "GFM-0067", customerName: "Ramesh Kumar", mobile: "7229809752", dueDate: "2026-12-15T00:00:00.000Z", amount: 2479, daysLate: 5, penalty: 50 }),
  ];

  const queue = buildOverdueQueueItems({ overdueRows: rows, brandingName: "BS FINCORP" });
  assert.equal(queue.length, 2);

  // First item is most overdue (GFM-0033 with 2 combined EMIs)
  assert.equal(queue[0].loanNo, "GFM-0033");
  assert.equal(queue[0].emiCount, 2);
  assert.equal(queue[0].amount, 5050);
  assert.equal(queue[0].penalty, 900);
  assert.equal(queue[0].daysOffset, 66);
  assert.match(queue[0].waMessage, /2 EMI/);
  assert.match(queue[0].waMessage, /₹5,050/);
  assert.match(queue[0].waMessage, /₹900/);

  // Single overdue EMI keeps standard overdue template
  assert.equal(queue[1].loanNo, "GFM-0067");
  assert.equal(queue[1].emiCount, 1);
  assert.match(queue[1].waMessage, /Ramesh Kumar/);
  assert.match(queue[1].waMessage, /GFM-0067/);
});
