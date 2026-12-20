import { Customer } from "@/models/Customer";
import { Loan } from "@/models/Loan";
import { Emi } from "@/models/Emi";
import { Payment } from "@/models/Payment";
import { computePenaltyForEmi, getPenaltyRuleObj } from "@/models/PenaltyRule";
import { isoDateIST, startOfISTDay, startOfToday as startOfCalendarToday } from "@/lib/dates";
import { currentTenantId } from "@/lib/tenant";
import { APP_TIME_ZONE } from "@/lib/money";
import { formatEmiNumbers } from "@/lib/emi-names";
import type { CollectionTrend, DashboardData, OverdueRow, ReminderRow, TodayCollectionRow } from "@/types";

const DAY_MS = 24 * 60 * 60 * 1000;

// The dashboard runs many aggregation queries, so its output is cached for a
// very short window. Switching back to the Dashboard tab then renders almost
// instantly, and any staleness is at most this TTL (mutations reflect after a
// few seconds). Mirrors the listCustomers server-cache pattern.
const DASHBOARD_CACHE_TTL_MS = 60_000;

let dashboardCache: { value: DashboardData; at: number; day: string; tenant: string } | null = null;
const dashboardInFlight = new Map<string, Promise<DashboardData>>();

export function invalidateDashboardCache(): void {
  dashboardCache = null;
  dashboardInFlight.clear();
}

// "Today" is the IST business day: IST midnight → next IST midnight. India has
// no DST, so a day is always exactly 24h. Without this, a payment made just
// after midnight IST would fall on the previous (UTC) day and be missed.
function startOfToday(today: Date): Date {
  return startOfISTDay(isoDateIST(today));
}

const tomorrow = (today: Date) => new Date(startOfToday(today).getTime() + DAY_MS);

type LeanCustomer = { name: string; mobile: string };

function populateCustomerName(c: LeanCustomer | null | undefined, fallback: string): string {
  return c ? c.name : fallback;
}

async function computeDashboardData(today: Date): Promise<DashboardData> {
  const startToday = startOfToday(today);
  const endToday = tomorrow(today);
  const calendarToday = startOfCalendarToday(today);

  const [totalCustomers, activeLoans, closedLoans] = await Promise.all([
    Customer.countDocuments(),
    Loan.countDocuments({ status: "active" }),
    Loan.countDocuments({ status: "closed" }),
  ]);

  const [
    disbursedAgg,
    closedLoanAgg,
    collectedAgg,
    todayAgg,
    partialEmis,
    activeLoanDocs,
    todayPayments,
    penaltyRule,
  ] = await Promise.all([
    Loan.aggregate<{ total: number }>([
      { $match: { status: "active" } },
      { $group: { _id: null, total: { $sum: "$financial.loanAmount" } } },
    ]),
    Loan.aggregate<{ total: number }>([
      { $match: { status: "closed" } },
      { $group: { _id: null, total: { $sum: "$financial.loanAmount" } } },
    ]),
    Payment.aggregate<{ total: number }>([
      { $match: { type: { $ne: "NOC_REPRINT" } } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
    Payment.aggregate<{ total: number }>([
      { $match: { createdAt: { $gte: startToday, $lt: endToday }, type: { $ne: "NOC_REPRINT" } } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
    // Partly-paid EMIs tracked separately as an operational bucket.
    Emi.countDocuments({ status: "partial" }),
    Loan.find({ status: "active" }).select("_id advance").lean().exec(),
    Payment.find({
      createdAt: { $gte: startToday, $lt: endToday },
      type: { $ne: "NOC_REPRINT" },
    })
      .sort({ createdAt: -1 })
      .lean(),
    getPenaltyRuleObj(),
  ]);

  const totalDisbursed = disbursedAgg[0]?.total ?? 0;
  const closedLoanAmount = closedLoanAgg[0]?.total ?? 0;
  const totalCollection = collectedAgg[0]?.total ?? 0;
  const todayCollection = todayAgg[0]?.total ?? 0;

  const activeLoanIds = activeLoanDocs.map((loan) => loan._id);
  // Prepaid credit already collected (extra over scheduled EMIs) reduces the
  // amount still owed, so the outstanding figure is net of it.
  const advanceCredit = activeLoanDocs.reduce(
    (sum, loan) => sum + ((loan as { advance?: number }).advance ?? 0),
    0
  );
  const reminderCutoff = new Date(calendarToday.getTime() + 7 * DAY_MS);

  const [pendingAmountAgg, pendingEmis, upcomingEmis, overdueEmisRows, reminderEmisRows] = await Promise.all([
    Emi.aggregate<{ total: number }>([
      {
        $match: {
          status: { $ne: "paid" },
          loanId: { $in: activeLoanIds },
        },
      },
      {
        $group: {
          _id: null,
          // Total outstanding (principal + interest) of the remaining balance
          // across all unpaid EMIs (both overdue and upcoming). Partial EMIs
          // only contribute their unpaid share.
          total: {
            $sum: {
              $cond: [
                { $gt: ["$amount", 0] },
                {
                  $max: [
                    0,
                    {
                      $subtract: [
                        { $add: ["$amount", { $ifNull: ["$carriedIn.amount", 0] }] },
                        { $ifNull: ["$paidAmount", 0] },
                      ],
                    },
                  ],
                },
                0,
              ],
            },
          },
        },
      },
    ]),
    Emi.countDocuments({
      status: { $ne: "paid" },
      loanId: { $in: activeLoanIds },
    }),
    Emi.countDocuments({
      status: { $ne: "paid" },
      dueDate: { $gte: calendarToday, $lt: reminderCutoff },
      loanId: { $in: activeLoanIds },
    }),
    Emi.find({ status: { $ne: "paid" }, dueDate: { $lt: calendarToday }, loanId: { $in: activeLoanIds } })
      .sort({ dueDate: 1 })
      .lean(),
    Emi.find({
      status: { $ne: "paid" },
      dueDate: { $gte: calendarToday, $lt: reminderCutoff },
      loanId: { $in: activeLoanIds },
    })
      .sort({ dueDate: 1 })
      .lean(),
  ]);
  // Outstanding = remaining principal + interest of upcoming EMIs, less any
  // advance credit the customer has already paid.
  const pendingAmount = Math.max(0, (pendingAmountAgg[0]?.total ?? 0) - advanceCredit);

  const rowLoanIds = [
    ...new Set([...overdueEmisRows, ...reminderEmisRows].map((emi) => emi.loanId.toString())),
  ];
  const rowLoans = await Loan.find({ _id: { $in: rowLoanIds } })
    .select("loanNo vehicle.name status customerId")
    .lean();
  const loanMap = new Map(rowLoans.map((loan) => [loan._id.toString(), loan]));

  const customers = await Customer.find({
    _id: { $in: [...new Set(rowLoans.map((loan) => loan.customerId.toString()))] },
  })
    .select("name mobile")
    .lean();
  const customerMap = new Map<string, LeanCustomer>();
  customers.forEach((c) => customerMap.set(c._id.toString(), { name: c.name, mobile: c.mobile }));

  const overdueRows: OverdueRow[] = [];
  const reminders: ReminderRow[] = [];
  const dueOf = (emi: {
    amount: number;
    paidAmount?: number | null;
    carriedIn?: { amount?: number | null } | null;
  }) =>
    Math.max(0, emi.amount + (emi.carriedIn?.amount ?? 0) - (emi.paidAmount ?? 0));
  for (const emi of overdueEmisRows) {
    const loan = loanMap.get(emi.loanId.toString());
    if (!loan) continue;
    const customer = customerMap.get(loan.customerId.toString());
    const late = await computePenaltyForEmi(
      emi.dueDate.toISOString(),
      emi.amount + (emi.carriedIn?.amount ?? 0),
      today,
      penaltyRule
    );
    overdueRows.push({
      emiId: emi._id.toString(),
      customerId: loan.customerId.toString(),
      customerName: populateCustomerName(customer, ""),
      mobile: customer?.mobile ?? "",
      loanNo: loan.loanNo,
      vehicle: loan.vehicle?.name ?? "",
      dueDate: emi.dueDate.toISOString(),
      amount: dueOf(emi),
      daysLate: late.daysLate,
      penalty: (emi.penalty ?? 0) > 0 ? (emi.penalty ?? 0) : late.penalty,
    });
  }

  for (const emi of reminderEmisRows) {
    const loan = loanMap.get(emi.loanId.toString());
    if (!loan) continue;
    const customer = customerMap.get(loan.customerId.toString());
    const due = new Date(emi.dueDate);
    reminders.push({
      emiId: emi._id.toString(),
      emiNo: emi.emiNo,
      customerId: loan.customerId.toString(),
      customerName: populateCustomerName(customer, ""),
      mobile: customer?.mobile ?? "",
      loanNo: loan.loanNo,
      vehicle: loan.vehicle?.name ?? "",
      dueDate: due.toISOString(),
      amount: dueOf(emi),
      daysLeft: Math.max(0, Math.round((due.getTime() - calendarToday.getTime()) / DAY_MS)),
    });
  }

  const unresolvedEmiIds = todayPayments
    .filter((p) => (!p.emiNumbers || p.emiNumbers.length === 0) && p.emiIds && p.emiIds.length > 0)
    .flatMap((p) => p.emiIds);
  let emiNoMap = new Map<string, number>();
  if (unresolvedEmiIds.length > 0) {
    const emis = await Emi.find({ _id: { $in: unresolvedEmiIds } }).select("_id emiNo").lean();
    emiNoMap = new Map(emis.map((e) => [e._id.toString(), e.emiNo]));
  }

  const todayRows: TodayCollectionRow[] = todayPayments.map((p) => {
    let emiNumbers = p.emiNumbers && p.emiNumbers.length > 0 ? p.emiNumbers : [];
    if (emiNumbers.length === 0 && p.emiIds && p.emiIds.length > 0) {
      emiNumbers = p.emiIds
        .map((id) => emiNoMap.get(id.toString()))
        .filter((n): n is number => typeof n === "number" && n > 0);
    }
    return {
      paymentId: p._id.toString(),
      receiptNo: p.receiptNo,
      customerId: p.customerId ? p.customerId.toString() : "",
      customerName: p.customerName,
      loanNo: p.loanNo,
      amount: p.amount,
      settled: (p.principal ?? 0) + (p.interest ?? 0) + (p.penalty ?? 0),
      discount: p.discount ?? 0,
      advanceUsed: p.advanceUsed ?? 0,
      advanceAdded: p.advanceAdded ?? 0,
      penalty: p.penalty,
      mode: p.mode,
      paidAt: p.createdAt.toISOString(),
      emiNumbers,
      emiDescription: formatEmiNumbers(emiNumbers),
    };
  });

  // Real-time collection trend calculations for the dashboard chart (all in IST)
  const { sevenDaysAgo, startOfMonth, sixMonthsAgo } = getIstTrendWindows(today);

  const [agg7Days, monthPayments, aggMonths] = await Promise.all([
    Payment.aggregate<{ _id: string; total: number }>([
      { $match: { createdAt: { $gte: sevenDaysAgo, $lt: endToday }, type: { $ne: "NOC_REPRINT" } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "+05:30" } }, total: { $sum: "$amount" } } },
    ]),
    Payment.find({
      createdAt: { $gte: startOfMonth, $lt: endToday },
      type: { $ne: "NOC_REPRINT" },
    })
      .select("createdAt amount")
      .lean(),
    Payment.aggregate<{ _id: string; total: number }>([
      { $match: { createdAt: { $gte: sixMonthsAgo, $lt: endToday }, type: { $ne: "NOC_REPRINT" } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "+05:30" } }, total: { $sum: "$amount" } } },
    ]),
  ]);

  const collectionTrend = buildCollectionTrends({
    today,
    agg7Days,
    monthPayments,
    aggMonths,
  });
  const overdueLoans = new Set(overdueRows.map((r) => r.loanNo)).size;

  return {
    totalCustomers,
    activeLoans,
    closedLoans,
    closedLoanAmount,
    pendingEmis,
    overdueEmis: overdueRows.length,
    overdueLoans,
    partialEmis,
    todayCollection,
    totalDisbursed,
    pendingAmount,
    totalCollection,
    upcomingEmis,
    overdueRows: overdueRows.sort((a, b) => b.daysLate - a.daysLate),
    todayRows,
    reminders: reminders.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    collectionTrend,
  };
}

export function getIstTrendWindows(today: Date) {
  const startToday = startOfToday(today);
  const endToday = tomorrow(today);
  const [istYear, istMonth] = isoDateIST(today).split("-").map(Number);
  const sevenDaysAgo = new Date(startToday.getTime() - 6 * DAY_MS);
  const startOfMonth = startOfISTDay(`${istYear}-${String(istMonth).padStart(2, "0")}-01`);
  const sixMonthsBack = new Date(Date.UTC(istYear, istMonth - 1 - 5, 1));
  const sixMonthsAgo = startOfISTDay(
    `${sixMonthsBack.getUTCFullYear()}-${String(sixMonthsBack.getUTCMonth() + 1).padStart(2, "0")}-01`
  );
  return { startToday, endToday, sevenDaysAgo, startOfMonth, sixMonthsAgo, istYear, istMonth };
}

export function buildCollectionTrends(input: {
  today: Date;
  agg7Days: Array<{ _id: string; total: number }>;
  monthPayments: Array<{ createdAt: Date | string; amount: number }>;
  aggMonths: Array<{ _id: string; total: number }>;
}): CollectionTrend {
  const { startToday, istYear, istMonth } = getIstTrendWindows(input.today);

  const dayMap = new Map(input.agg7Days.map((d) => [d._id, d.total]));
  const weekTrend = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(startToday.getTime() - i * DAY_MS);
    const dateStr = isoDateIST(d);
    const label = new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      timeZone: APP_TIME_ZONE,
    }).format(d);
    weekTrend.push({ label, amount: dayMap.get(dateStr) ?? 0 });
  }

  const weekSums = [0, 0, 0, 0, 0];
  for (const p of input.monthPayments) {
    const dayNum = Number(isoDateIST(new Date(p.createdAt)).slice(8, 10));
    const wIdx = Math.min(4, Math.floor((dayNum - 1) / 7));
    weekSums[wIdx] += p.amount;
  }
  const monthTrend = [
    { label: "Week 1", amount: weekSums[0] },
    { label: "Week 2", amount: weekSums[1] },
    { label: "Week 3", amount: weekSums[2] },
    { label: "Week 4", amount: weekSums[3] },
    { label: "Week 5", amount: weekSums[4] },
  ];

  const monthMap = new Map(input.aggMonths.map((m) => [m._id, m.total]));
  const yearTrend = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(istYear, istMonth - 1 - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const label = new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" }).format(d);
    yearTrend.push({ label, amount: monthMap.get(key) ?? 0 });
  }

  return { week: weekTrend, month: monthTrend, year: yearTrend };
}

export async function getDashboardData(today = new Date()): Promise<DashboardData> {
  const tenant = currentTenantId() ?? "global";
  const day = `${isoDateIST(today)}::${tenant}`;
  if (dashboardCache && dashboardCache.day === day && Date.now() - dashboardCache.at < DASHBOARD_CACHE_TTL_MS) {
    return dashboardCache.value;
  }
  // Coalesce simultaneous renders so the aggregations only run once per tenant.
  const existing = dashboardInFlight.get(day);
  if (existing) return existing;
  const pending = computeDashboardData(today)
    .then((value) => {
      dashboardCache = { value, at: Date.now(), day, tenant };
      dashboardInFlight.delete(day);
      return value;
    })
    .catch((err) => {
      dashboardInFlight.delete(day);
      throw err;
    });
  dashboardInFlight.set(day, pending);
  return pending;
}