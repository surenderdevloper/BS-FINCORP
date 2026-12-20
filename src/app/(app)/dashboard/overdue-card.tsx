"use client";

import { useMemo } from "react";
import Link from "next/link";
import { Badge, Card, CardHeader } from "@/components/ui";
import { Icon } from "@/components/icons";
import { SmsComposer } from "@/components/sms-composer";
import { WhatsAppShare } from "@/components/whatsapp-share";
import { buildCollectionFollowUpMessage, buildEmiReminderMessage } from "@/lib/whatsapp";
import { buildOverdueQueueItems } from "@/lib/reminder-queue";
import { ReminderQueueModal, useReminderQueueSent } from "@/components/reminder-queue-modal";
import { inr, formatDate } from "@/lib/money";
import type { OverdueRow } from "@/types";

export function OverdueCard({
  overdueRows,
  overdueEmis,
  overdueLoans,
  brandingName = "",
  officePhone = "",
  waOverdue = "",
  waFollowupFriendly = "",
  waFollowupStatus = "",
  waFollowupContact = "",
  smsOverdue = "",
}: {
  overdueRows: OverdueRow[];
  overdueEmis: number;
  overdueLoans?: number;
  brandingName?: string;
  officePhone?: string;
  waOverdue?: string;
  waFollowupFriendly?: string;
  waFollowupStatus?: string;
  waFollowupContact?: string;
  smsOverdue?: string;
}) {
  const { sentIds, markSent, resetSent } = useReminderQueueSent("overdue");

  const queueItems = useMemo(
    () =>
      buildOverdueQueueItems({
        overdueRows,
        brandingName,
        officePhone,
        waOverdue,
        smsOverdue,
      }),
    [overdueRows, brandingName, officePhone, waOverdue, smsOverdue]
  );

  function overdueTemplates(row: OverdueRow) {
    const base = {
      customerName: row.customerName,
      loanNo: row.loanNo,
      amount: row.amount,
      brandingName,
      officePhone,
    };
    return [
      {
        key: "overdue",
        label: "Overdue reminder",
        message: buildEmiReminderMessage("overdue", { ...base, dueDate: row.dueDate }, waOverdue),
      },
      {
        key: "friendly",
        label: "Friendly follow-up",
        message: buildCollectionFollowUpMessage("friendly", base, waFollowupFriendly),
      },
      {
        key: "status",
        label: "Ask payment date",
        message: buildCollectionFollowUpMessage("status", base, waFollowupStatus),
      },
      {
        key: "office",
        label: "Contact office",
        message: buildCollectionFollowUpMessage("contact_office", { ...base, officePhone }, waFollowupContact),
      },
    ];
  }

  const loanCount = overdueLoans ?? queueItems.length;

  return (
    <Card className="min-w-0">
      <CardHeader
        title="Overdue EMIs"
        subtitle="Unpaid installments past their due date"
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {queueItems.length > 0 && (
              <ReminderQueueModal
                scope="overdue"
                title="Overdue Reminder Queue"
                triggerLabel={`Remind All (${loanCount})`}
                items={queueItems}
                sentIds={sentIds}
                onMarkSent={markSent}
                onResetSent={resetSent}
              />
            )}
            {overdueEmis > 0 ? (
              <Badge tone="red">{overdueEmis} overdue</Badge>
            ) : (
              <Badge tone="green">All clear</Badge>
            )}
          </div>
        }
      />
      <div>
        {overdueRows.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-zinc-500">
            No overdue EMIs. Everything is on track.
          </p>
        ) : (
          <div className="relative min-w-0">
            <div className="ml-3 flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 pl-4 pr-4 pt-2 sm:pl-5">
              {overdueRows.map((row) => (
                <article
                  key={row.emiId}
                  className="ml-1 flex w-[78%] shrink-0 snap-start flex-col gap-2.5 rounded-xl border border-zinc-200 bg-white p-3.5 shadow-sm sm:w-72"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-zinc-900">
                        {row.customerName || "—"}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-zinc-400">
                        {row.loanNo}
                        {sentIds.has(row.loanNo) && (
                          <span className="ml-1.5 font-semibold text-emerald-600">· ✓ Reminded today</span>
                        )}
                      </p>
                    </div>
                    <Badge tone="red">{row.daysLate}d late</Badge>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs text-zinc-500">
                    <span className="min-w-0 truncate">{row.vehicle || "—"}</span>
                    <span className="shrink-0">Due {formatDate(row.dueDate)}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-2.5">
                    <span className="text-base font-bold text-zinc-900">{inr(row.amount)}</span>
                    <span className="text-xs text-zinc-500">{row.mobile || "—"}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-medium text-red-600">+{inr(row.penalty)} penalty</span>
                    <span className="flex flex-wrap items-center justify-end gap-1.5">
                      <SmsComposer
                        type="overdue"
                        customerName={row.customerName}
                        mobile={row.mobile}
                        loanNo={row.loanNo}
                        amount={row.amount}
                        dueDate={row.dueDate}
                        template={smsOverdue}
                        brandingName={brandingName}
                        officePhone={officePhone}
                      />
                      <WhatsAppShare
                        recipientName={row.customerName}
                        mobile={row.mobile}
                        title="WhatsApp Reminder"
                        subtitle={`${row.loanNo} · overdue EMI`}
                        templates={overdueTemplates(row)}
                      />
                      <Link
                        href={`/emi-pay?loan=${row.loanNo}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-700"
                      >
                        <Icon name="cash" size={14} /> Collect
                      </Link>
                    </span>
                  </div>
                </article>
              ))}
            </div>
            {overdueRows.length > 1 && (
              <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-white to-transparent" />
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
