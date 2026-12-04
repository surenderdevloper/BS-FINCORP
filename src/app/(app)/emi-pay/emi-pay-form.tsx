"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Badge, Button, Card, CardHeader } from "@/components/ui";
import { Field, Input, Select } from "@/components/form";
import { Icon } from "@/components/icons";
import { WhatsAppShare } from "@/components/whatsapp-share";
import { EmiAmount } from "@/components/emi-amount";
import { formatDate, inr, APP_TIME_ZONE } from "@/lib/money";
import { buildPaymentConfirmationMessage } from "@/lib/whatsapp";
import { CUSTOMERS_LIST_CACHE_KEY, cachedGet, invalidateCached } from "@/lib/client-fetch";
import type { EmiRow, LoanDetail } from "@/lib/loans";

interface LoanSummaryResult {
  _id: string;
  loanNo: string;
  customer: { name: string };
}

export interface Company {
  companyName: string;
  address?: string;
  phone?: string;
  logo?: string;
}

interface ReceiptDocConfig {
  receiptTitle: string;
  receiptFooterNote: string;
  signOffReceived: string;
  signOffCustomer: string;
  showGstOnReceipt: boolean;
  showLogoOnPrint: boolean;
  printLogo: string;
}

const DEFAULT_DOCS: ReceiptDocConfig = {
  receiptTitle: "Payment Receipt",
  receiptFooterNote: "This is a computer-generated receipt.",
  signOffReceived: "Received By",
  signOffCustomer: "Customer Sign",
  showGstOnReceipt: true,
  showLogoOnPrint: true,
  printLogo: "",
};

interface ReceiptResult {
  receiptNo: string;
  loanNo: string;
  customerName: string;
  amount: number;
  emiTotal: number;
  penalty: number;
  discount: number;
  advanceUsed: number;
  advanceAdded: number;
  carriedForward: number;
  carriedToEmiNo: number;
  paidCount: number;
  emiNumbers?: number[];
  emiDescription?: string;
  mode: string;
  paidAt: string;
  loanClosed?: boolean;
}

const defaultDue = (emis: EmiRow[]) => {
  const overdue = emis.filter((e) => e.status !== "paid" && e.penalty > 0);
  if (overdue.length) return overdue.map((e) => e._id);
  const earliest = emis.find((e) => e.status !== "paid");
  return earliest ? [earliest._id] : [];
};

const localDateStr = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

export function EmiPayForm({
  preselectedLoan,
  paymentTemplate = "",
  documents = DEFAULT_DOCS,
  company: initialCompany = null,
}: {
  preselectedLoan?: string;
  paymentTemplate?: string;
  documents?: ReceiptDocConfig;
  company?: Company | null;
}) {
  const [search, setSearch] = useState(preselectedLoan ?? "");
  const [results, setResults] = useState<LoanSummaryResult[]>([]);
  const [loan, setLoan] = useState<LoanDetail | null>(null);
  const [company, setCompany] = useState<Company | null>(initialCompany);
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<"cash" | "online">("cash");
  const [notes, setNotes] = useState("");
  const [discount, setDiscount] = useState("");
  const [amountReceived, setAmountReceived] = useState("");
  const [carryForward, setCarryForward] = useState(true);
  const [paymentDate, setPaymentDate] = useState(() => localDateStr());
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadDetail = useCallback(async (loanNo: string, payDate?: string) => {
    setLoadingDetail(true);
    try {
      const qs = payDate ? `?paymentDate=${encodeURIComponent(payDate)}` : "";
      const res = await fetch(`/api/loans/${loanNo}${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error("load failed");
      const data = (await res.json()) as { loan: LoanDetail };
      setLoan(data.loan);
      setSelected(defaultDue(data.loan.emis));
      setDiscount("");
      setAmountReceived("");
    } catch {
      /* handled by caller */
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const loadList = useCallback(async (q: string) => {
    try {
      const params = new URLSearchParams({ status: "active", limit: "50", picker: "1" });
      if (q.trim()) params.set("search", q.trim());
      const res = await fetch(`/api/loans?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { loans: LoanSummaryResult[] };
      setResults(data.loans.filter((l) => l.customer.name));
    } catch {
      setError("Search failed.");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadList(""), 0);
    return () => clearTimeout(t);
  }, [loadList]);

  useEffect(() => {
    document.title = "EMI Pay";
    // The server page already provides the branding; only fetch when it did not.
    if (initialCompany) return;
    void cachedGet<{ company: Company }>("/api/settings")
      .then(({ data }) => setCompany(data.company))
      .catch(() => {
        /* settings optional for payment flow */
      });
  }, [initialCompany]);

  useEffect(() => {
    if (!preselectedLoan) return;
    const t = setTimeout(() => void loadDetail(preselectedLoan, paymentDate), 0);
    return () => clearTimeout(t);
  }, [preselectedLoan, loadDetail, paymentDate]);

  const onSearch = (v: string) => {
    setSearch(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => void loadList(v), 350);
  };

  const selectLoan = useCallback(
    async (loanNo: string) => {
      setError(null);
      setReceipt(null);
      await loadDetail(loanNo, paymentDate);
    },
    [loadDetail, paymentDate]
  );

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const selectedRows = (loan?.emis ?? []).filter((e) => selected.includes(e._id));
  const carriedInTotal = selectedRows.reduce((n, e) => n + e.carriedIn, 0);
  const emiTotal = selectedRows.reduce((n, e) => n + e.remaining, 0);
  const penaltyTotal = selectedRows.reduce((n, e) => n + e.penalty, 0);
  const discountValue = discount.trim() === "" ? 0 : Math.max(0, Number(discount) || 0);
  const advance = loan?.advance ?? 0;
  const payable = Math.max(0, emiTotal + penaltyTotal - discountValue - advance);
  const amountReceivedValue =
    amountReceived.trim() === "" ? payable : Math.max(0, Number(amountReceived) || 0);
  const shortfall = Math.max(0, payable - amountReceivedValue);
  const excess = Math.max(0, amountReceivedValue - payable);

  const onCollect = async () => {
    if (!loan || !selected.length) return;
    setCollecting(true);
    setError(null);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loanNo: loan.loanNo,
          emiIds: selected,
          mode,
          notes,
          discount: discountValue,
          amount: amountReceivedValue,
          paymentDate,
          carryForward,
        }),
      });
      const data = (await res.json()) as { error?: string; payment?: ReceiptResult };
      if (!res.ok) {
        setError(data.error ?? "Could not record payment.");
        return;
      }
      invalidateCached(CUSTOMERS_LIST_CACHE_KEY);
      if (data.payment) setReceipt(data.payment);
      if (data.payment?.loanClosed) {
        void loadList("");
      }
      void loadDetail(loan.loanNo, paymentDate);
    } catch {
      setError("Network error while saving payment.");
    } finally {
      setCollecting(false);
    }
  };

  const reset = () => {
    setReceipt(null);
    setLoan(null);
    setSelected([]);
    setSearch("");
    setResults([]);
    void loadList("");
    setNotes("");
    setDiscount("");
    setAmountReceived("");
    setPaymentDate(localDateStr());
  };

  return (
    <div className="space-y-5 print:space-y-0">
      <div className="no-print">
        <h1 className="text-xl font-bold text-zinc-900">EMI Pay</h1>
        <p className="text-sm text-zinc-500">Find a loan and collect its due EMIs with a printable receipt.</p>
      </div>

      <Card className="no-print">
        <CardHeader title="Find active loan" subtitle="Pick from the list below or search by number / customer name" />
        <div className="p-4 sm:p-5">
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-zinc-400">
              <Icon name="search" size={16} />
            </span>
            <Input
              className="pl-9"
              placeholder="e.g. GFM-0006 or customer name…"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
            />
          </div>
          {results.length > 0 && (
            <ul className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-zinc-200">
              {results.map((l) => (
                <li key={l._id}>
                  <button
                    onClick={() => void selectLoan(l.loanNo)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-zinc-50"
                  >
                    <span className="min-w-0 truncate font-medium text-zinc-900">{l.customer.name}</span>
                    <span className="shrink-0 font-mono text-xs text-zinc-500">{l.loanNo}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      {loadingDetail && <p className="text-sm text-zinc-500">Loading loan schedule…</p>}

      {error && (
        <div className="no-print flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <Icon name="alert" size={16} /> {error}
        </div>
      )}

      {loan && !receipt && (
        <div className="no-print space-y-5">
          <Card>
            <CardHeader
              title={`${loan.customer.name} · ${loan.loanNo}`}
              subtitle={`${loan.vehicle.name} · ${formatDate(loan.startDate)} · EMI ${inr(loan.paymentPlan.monthlyEmi)}/mo`}
              action={
                <Badge tone={loan.totals.overdueCount > 0 ? "red" : "green"}>
                  {loan.totals.overdueCount > 0 ? `${loan.totals.overdueCount} overdue` : "On track"}
                </Badge>
              }
            />
            {advance > 0 && (
              <div className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800 sm:px-5">
                Advance credit available: {inr(advance)} — applied automatically to this collection.
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 text-xs uppercase tracking-wide text-zinc-400">
                    <th className="whitespace-nowrap w-10 px-3 py-2.5 sm:px-5" />
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">EMI</th>
                    <th className="whitespace-nowrap px-3 py-2.5 font-medium">Due Date</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Principal</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Interest</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Amount</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium">Penalty</th>
                    <th className="whitespace-nowrap px-3 py-2.5 sm:px-5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-50">
                  {loan.emis.map((e) => {
                    const isOverdue = e.status !== "paid" && e.penalty > 0;
                    const checked = selected.includes(e._id);
                    return (
                      <tr key={e._id} className={e.status === "paid" ? "opacity-50" : "hover:bg-zinc-50/60"}>
                        <td className="px-3 py-2.5 sm:px-5">
                          {e.status !== "paid" && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggle(e._id)}
                              className="h-4 w-4 rounded border-zinc-300 accent-emerald-600"
                            />
                          )}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 font-mono text-xs ${isOverdue ? "font-bold text-red-600" : "text-zinc-500"}`}
                        >
                          {String(e.emiNo).padStart(2, "0")}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-zinc-600">{formatDate(e.dueDate)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-600">{inr(e.principal)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-zinc-600">{inr(e.interest)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <EmiAmount
                            amount={e.amount}
                            carriedIn={e.carriedIn}
                            totalDue={e.totalDue}
                            status={e.status}
                            remaining={e.remaining}
                          />
                          {e.status === "paid" && e.carriedForward > 0 && (
                            <span className="block text-[10px] font-normal text-zinc-500">
                              {inr(e.paidAmount)} collected
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-red-600">{e.penalty > 0 ? inr(e.penalty) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right sm:px-5">
                          {e.status === "paid" ? (
                            <Badge tone="green">Paid</Badge>
                          ) : e.status === "partial" ? (
                            <Badge tone="amber">Partial</Badge>
                          ) : isOverdue ? (
                            <Badge tone="red">Overdue</Badge>
                          ) : (
                            <Badge tone="zinc">Due</Badge>
                          )}
                          {e.carriedForward > 0 && (
                            <span className="block text-[10px] font-normal text-sky-600">
                              {inr(e.carriedForward)} carried to next EMI
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader title="Collect payment" subtitle={`${selected.length} EMI${selected.length === 1 ? "" : "s"} selected`} />
            <div className="space-y-4 p-4 sm:p-5">
              {selected.length > 0 && (
                <div className="rounded-lg bg-zinc-50 p-4 text-sm">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <p className="text-xs text-zinc-500">EMI Amount</p>
                      <p className="font-semibold text-zinc-900">
                        {inr(selectedRows.reduce((n, e) => n + e.amount, 0))}
                      </p>
                      {carriedInTotal > 0 && (
                        <p className="text-[10px] text-sky-700">+ {inr(carriedInTotal)} carried in</p>
                      )}
                    </div>
                    <div>
                      <p className="text-xs text-zinc-500">Due Date</p>
                      <p className="font-semibold text-zinc-900">
                        {selectedRows.map((e) => formatDate(e.dueDate)).join(", ")}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-zinc-500">Penalty</p>
                      <p className="font-semibold text-red-600">{inr(penaltyTotal)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-zinc-500">Discount</p>
                      <p className="font-semibold text-zinc-900">-{inr(discountValue)}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-zinc-200 pt-3">
                    <span className="text-xs text-zinc-500">
                      {inr(emiTotal)}
                      {carriedInTotal > 0 ? " (incl. carried in)" : ""} + {inr(penaltyTotal)} −{" "}
                      {inr(discountValue)}
                      {advance > 0 ? ` − ${inr(advance)} advance` : ""}
                    </span>
                    <span className="text-right">
                      <span className="block text-xs text-zinc-500">Payable Now</span>
                      <span className="text-lg font-bold text-emerald-700">{inr(payable)}</span>
                    </span>
                  </div>
                  {excess > 0 && (
                    <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Extra {inr(excess)} will be saved as advance credit for the next EMI.
                    </p>
                  )}
                  {shortfall > 0 && (
                    <p className="mt-3 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">
                      Short by {inr(shortfall)} —{" "}
                      {carryForward
                        ? "this month will be marked paid and the balance will be added to the next EMI."
                        : "the selected EMI(s) will be marked partially paid."}
                    </p>
                  )}
                  {shortfall > 0 && (
                    <label className="mt-2 flex items-start gap-2 text-xs text-zinc-600">
                      <input
                        type="checkbox"
                        checked={carryForward}
                        onChange={(e) => setCarryForward(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-zinc-300 accent-emerald-600"
                      />
                      <span>
                        Carry the unpaid balance to the next EMI (this month is settled and the
                        remaining amount is added to the next instalment).
                      </span>
                    </label>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Payment Mode">
                  <Select value={mode} onChange={(e) => setMode(e.target.value as "cash" | "online")}>
                    <option value="cash">Cash</option>
                    <option value="online">Online (UPI / Bank)</option>
                  </Select>
                </Field>
                <Field label="Payment Date" required hint="Penalty is calculated from this date.">
                  <Input
                    type="date"
                    value={paymentDate}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPaymentDate(v);
                      // Avoid a duplicate fetch: the preselected-loan effect already
                      // reloads on paymentDate change. Only reload here when the loan
                      // was picked via search (no preselected value).
                      if (loan && !preselectedLoan) void loadDetail(loan.loanNo, v);
                    }}
                  />
                </Field>
                <Field label="Amount Received (₹)" hint={`Leave blank to collect the full ${inr(payable)}.`}>
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    placeholder={String(payable)}
                    value={amountReceived}
                    onChange={(e) => setAmountReceived(e.target.value)}
                  />
                </Field>
                <Field label="Discount (₹)" hint="Optional. Negative values are ignored.">
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    placeholder="0"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                  />
                </Field>
                <div className="sm:col-span-2">
                  <Field label="Notes (optional)">
                    <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Any remarks…" />
                  </Field>
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                <Button
                  variant="primary"
                  onClick={onCollect}
                  disabled={collecting || !selected.length || loan.totals.pendingCount === 0}
                >
                  <Icon name="cash" size={16} />
                  {collecting ? "Recording…" : `Collect ${inr(amountReceivedValue)}`}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {receipt && (
        <div>
          <div className="no-print mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">Payment recorded</h2>
              <p className="text-sm text-zinc-500">Receipt {receipt.receiptNo} generated. Print a copy below.</p>
              {receipt.loanClosed && (
                <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
                  <Icon name="check" size={14} />
                  <span>All EMIs paid — Loan {receipt.loanNo} is now Closed.</span>
                  <Link
                    href={`/noc?loan=${encodeURIComponent(receipt.loanNo)}`}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 font-semibold text-white hover:bg-emerald-700"
                  >
                    <Icon name="noc" size={12} /> Generate NOC
                  </Link>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {loan && (
                <WhatsAppShare
                  recipientName={receipt.customerName}
                  mobile={loan.customer.mobile}
                  title="Payment Confirmation"
                  subtitle={`Receipt ${receipt.receiptNo}`}
                  triggerVariant="secondary"
                  triggerLabel="WhatsApp"
                  templates={[
                    {
                      key: "confirmation",
                      label: "Payment confirmation",
                      message: buildPaymentConfirmationMessage(
                        {
                          customerName: receipt.customerName,
                          amount: receipt.amount,
                          paidAt: receipt.paidAt,
                          receiptNo: receipt.receiptNo,
                          loanNo: receipt.loanNo,
                          brandingName: company?.companyName,
                        },
                        paymentTemplate
                      ),
                    },
                  ]}
                />
              )}
              <Button onClick={() => window.print()}>
                <Icon name="print" size={16} /> Print Receipt
              </Button>
              <Button variant="secondary" onClick={reset}>
                New Payment
              </Button>
            </div>
          </div>

          <Card className="print-doc mx-auto max-w-md overflow-hidden p-0 sm:p-0">
            <div className="print-letterhead px-6 pb-5 pt-6 text-center">
              {documents.showLogoOnPrint && documents.printLogo ? (
                <img src={documents.printLogo} alt="" className="print-logo mx-auto mb-2" />
              ) : null}
              <p className="print-letterhead-name">{company?.companyName ?? "Gigabyte Finance Manager"}</p>
              {company?.address && <p className="print-letterhead-detail mt-1 text-xs">{company.address}</p>}
              {company?.phone && <p className="print-letterhead-detail mt-0.5 text-xs">Ph: {company.phone}</p>}
            </div>
            <div className="p-6 sm:p-8">
              <div className="text-center">
                <p className="print-title text-base">{documents.receiptTitle || "Payment Receipt"}</p>
                <p className="mt-1 font-mono text-sm text-zinc-700">{receipt.receiptNo}</p>
              </div>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Date</dt>
                  <dd className="font-medium text-zinc-900">{formatDate(receipt.paidAt)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Customer</dt>
                  <dd className="font-medium text-zinc-900">{receipt.customerName}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Loan No</dt>
                  <dd className="font-mono text-zinc-900">{receipt.loanNo}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">EMI No.</dt>
                  <dd className="font-semibold text-emerald-800">
                    {receipt.emiDescription || (receipt.paidCount > 0 ? `EMI (${receipt.paidCount})` : "—")}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Mode</dt>
                  <dd className="capitalize text-zinc-900">{receipt.mode}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">EMI Total</dt>
                  <dd className="text-zinc-900">{inr(receipt.emiTotal)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Penalty</dt>
                  <dd className="text-zinc-800">{inr(receipt.penalty)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-zinc-500">Discount</dt>
                  <dd className="text-zinc-800">{receipt.discount > 0 ? `-${inr(receipt.discount)}` : "—"}</dd>
                </div>
                {receipt.advanceUsed > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-zinc-500">Advance Used</dt>
                    <dd className="text-zinc-800">-{inr(receipt.advanceUsed)}</dd>
                  </div>
                )}
                {receipt.advanceAdded > 0 && (
                  <div className="flex justify-between">
                    <dt className="text-zinc-500">Advance Saved</dt>
                    <dd className="text-zinc-800">{inr(receipt.advanceAdded)}</dd>
                  </div>
                )}
                {receipt.carriedForward > 0 && (
                  <div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-zinc-500">
                        Balance carried to{" "}
                        {receipt.carriedToEmiNo ? `EMI ${receipt.carriedToEmiNo}` : "next EMI"}
                      </dt>
                      <dd className="text-zinc-800">{inr(receipt.carriedForward)}</dd>
                    </div>
                    <dd className="text-[11px] leading-snug text-zinc-500">
                      This instalment is settled; the unpaid part is added to the next EMI.
                    </dd>
                  </div>
                )}
              </dl>
              <div className="print-total mt-4 flex items-center justify-between rounded-lg px-4 py-3">
                <span className="text-sm font-semibold">Amount Received</span>
                <span className="text-xl font-bold">{inr(receipt.amount)}</span>
              </div>
              <div className="mt-8 flex flex-wrap items-end justify-between gap-x-4 gap-y-2 text-xs text-zinc-500">
                <span className="break-all">{documents.signOffReceived || "Received By"}: _______________</span>
                <span className="break-all">{documents.signOffCustomer || "Customer Sign"}: _______________</span>
              </div>
              {documents.receiptFooterNote && (
                <p className="mt-4 text-center text-[11px] italic text-zinc-500">{documents.receiptFooterNote}</p>
              )}
            </div>
          </Card>
        </div>
      )}

      {!loan && !receipt && (
        <div className="no-print rounded-xl border border-dashed border-zinc-200 bg-white/60 px-6 py-12 text-center">
          <p className="text-sm text-zinc-500">Search an active loan above to start collecting EMIs.</p>
        </div>
      )}
    </div>
  );
}