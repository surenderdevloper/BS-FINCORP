import { buildEmiReminderMessage, formatMessageDate, WHATSAPP_BRANDING } from "@/lib/whatsapp";
import { buildSmsMessage, SMS_BRANDING } from "@/lib/sms";
import { inr } from "@/lib/money";
import type { OverdueRow, ReminderRow } from "@/types";

export interface QueueItem {
  /** Unique identifier (`emiId` for upcoming, `loanNo` for grouped overdue). */
  id: string;
  loanNo: string;
  customerName: string;
  mobile: string;
  vehicle: string;
  amount: number;
  penalty: number;
  dueDate: string;
  /** Days until due for upcoming (0 = today), or max days late for overdue. */
  daysOffset: number;
  emiCount: number;
  badgeLabel: string;
  waMessage: string;
  smsMessage: string;
}

function upcomingDaysLabel(days: number): string {
  if (days === 0) return "Due today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}

function buildSignoffLines(brandingName?: string, officePhone?: string): string[] {
  const b = brandingName?.trim() || WHATSAPP_BRANDING || SMS_BRANDING;
  const phone = officePhone?.trim() || (b.toUpperCase().includes("BS FINCORP") ? "9828295643, 8890732992" : "");
  return phone ? [`- ${b}`, `Contact: ${phone}`] : [`- ${b}`];
}

/**
 * Build the dynamic reminder queue from whatever rows are currently in
 * "Upcoming EMIs — Next 7 Days". Never uses any fixed/hardcoded limit.
 */
export function buildUpcomingQueueItems(input: {
  reminders: ReminderRow[];
  onlyDueToday?: boolean;
  brandingName?: string;
  officePhone?: string;
  waUpcoming?: string;
  waDuetoday?: string;
  smsUpcoming?: string;
}): QueueItem[] {
  const {
    reminders,
    onlyDueToday = false,
    brandingName = "",
    officePhone = "",
    waUpcoming = "",
    waDuetoday = "",
    smsUpcoming = "",
  } = input;

  const filtered = onlyDueToday ? reminders.filter((r) => r.daysLeft === 0) : reminders;

  return filtered.map((row) => {
    const waKind = row.daysLeft === 0 ? "duetoday" : "upcoming";
    const waTpl = row.daysLeft === 0 ? waDuetoday : waUpcoming;
    const msgInput = {
      customerName: row.customerName,
      loanNo: row.loanNo,
      amount: row.amount,
      dueDate: row.dueDate,
      brandingName,
      officePhone,
    };
    return {
      id: row.emiId,
      loanNo: row.loanNo,
      customerName: row.customerName,
      mobile: row.mobile,
      vehicle: row.vehicle,
      amount: row.amount,
      penalty: 0,
      dueDate: row.dueDate,
      daysOffset: row.daysLeft,
      emiCount: 1,
      badgeLabel: `${upcomingDaysLabel(row.daysLeft)} · EMI #${row.emiNo}`,
      waMessage: buildEmiReminderMessage(waKind, msgInput, waTpl),
      smsMessage: buildSmsMessage("upcoming", msgInput, smsUpcoming),
    };
  });
}

function buildGroupedOverdueMessage(input: {
  customerName: string;
  loanNo: string;
  emiCount: number;
  totalAmount: number;
  totalPenalty: number;
  earliestDueDate: string;
  brandingName?: string;
  officePhone?: string;
}): string {
  const name = input.customerName.trim() || "ग्राहक";
  const amountText = inr(input.totalAmount);
  const dateText = formatMessageDate(input.earliestDueDate);
  const signoff = buildSignoffLines(input.brandingName, input.officePhone);
  const penaltyLine =
    input.totalPenalty > 0
      ? `कुल देय राशि: ${amountText} (+${inr(input.totalPenalty)} पेनल्टी)।`
      : `कुल बकाया राशि: ${amountText}।`;

  return [
    `नमस्ते ${name} जी,`,
    `आपके लोन ${input.loanNo} की ${input.emiCount} EMI (दिनांक ${dateText} से) बकाया चल रही हैं।`,
    penaltyLine,
    `कृपया शीघ्र भुगतान करें।`,
    ``,
    ...signoff,
  ].join("\n");
}

/**
 * Group Overdue EMIs by loan number so a borrower with multiple late EMIs
 * receives one clear consolidated reminder rather than duplicate pings.
 * Dynamically adapts to whatever overdue rows exist on the Dashboard.
 */
export function buildOverdueQueueItems(input: {
  overdueRows: OverdueRow[];
  brandingName?: string;
  officePhone?: string;
  waOverdue?: string;
  smsOverdue?: string;
}): QueueItem[] {
  const {
    overdueRows,
    brandingName = "",
    officePhone = "",
    waOverdue = "",
    smsOverdue = "",
  } = input;

  const grouped = new Map<
    string,
    {
      loanNo: string;
      customerName: string;
      mobile: string;
      vehicle: string;
      amount: number;
      penalty: number;
      earliestDueDate: string;
      maxDaysLate: number;
      emiCount: number;
    }
  >();

  for (const row of overdueRows) {
    const existing = grouped.get(row.loanNo);
    if (!existing) {
      grouped.set(row.loanNo, {
        loanNo: row.loanNo,
        customerName: row.customerName,
        mobile: row.mobile,
        vehicle: row.vehicle,
        amount: row.amount,
        penalty: row.penalty,
        earliestDueDate: row.dueDate,
        maxDaysLate: row.daysLate,
        emiCount: 1,
      });
    } else {
      existing.amount += row.amount;
      existing.penalty += row.penalty;
      existing.emiCount += 1;
      existing.maxDaysLate = Math.max(existing.maxDaysLate, row.daysLate);
      if (row.dueDate < existing.earliestDueDate) {
        existing.earliestDueDate = row.dueDate;
      }
      if (!existing.mobile && row.mobile) existing.mobile = row.mobile;
      if (!existing.customerName && row.customerName) existing.customerName = row.customerName;
    }
  }

  return Array.from(grouped.values())
    .sort((a, b) => b.maxDaysLate - a.maxDaysLate)
    .map((g) => {
      if (g.emiCount === 1) {
        const msgInput = {
          customerName: g.customerName,
          loanNo: g.loanNo,
          amount: g.amount,
          dueDate: g.earliestDueDate,
          brandingName,
          officePhone,
        };
        return {
          id: g.loanNo,
          loanNo: g.loanNo,
          customerName: g.customerName,
          mobile: g.mobile,
          vehicle: g.vehicle,
          amount: g.amount,
          penalty: g.penalty,
          dueDate: g.earliestDueDate,
          daysOffset: g.maxDaysLate,
          emiCount: 1,
          badgeLabel: `${g.maxDaysLate}d late`,
          waMessage: buildEmiReminderMessage("overdue", msgInput, waOverdue),
          smsMessage: buildSmsMessage("overdue", msgInput, smsOverdue),
        };
      }

      const combinedMsg = buildGroupedOverdueMessage({
        customerName: g.customerName,
        loanNo: g.loanNo,
        emiCount: g.emiCount,
        totalAmount: g.amount,
        totalPenalty: g.penalty,
        earliestDueDate: g.earliestDueDate,
        brandingName,
        officePhone,
      });

      return {
        id: g.loanNo,
        loanNo: g.loanNo,
        customerName: g.customerName,
        mobile: g.mobile,
        vehicle: g.vehicle,
        amount: g.amount,
        penalty: g.penalty,
        dueDate: g.earliestDueDate,
        daysOffset: g.maxDaysLate,
        emiCount: g.emiCount,
        badgeLabel: `${g.maxDaysLate}d late · ${g.emiCount} EMIs`,
        waMessage: combinedMsg,
        smsMessage: combinedMsg,
      };
    });
}
