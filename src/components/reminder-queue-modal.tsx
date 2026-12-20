"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Badge } from "@/components/ui";
import { Icon } from "@/components/icons";
import { useFeatures } from "@/components/feature-context";
import { isoDateIST } from "@/lib/dates";
import { formatDate, inr } from "@/lib/money";
import { buildWhatsAppUrl, toWhatsAppNumber } from "@/lib/whatsapp";
import { buildSmsUrl, countSmsParts, detectSmsTarget, normalizeMobile, type SmsTarget } from "@/lib/sms";
import type { QueueItem } from "@/lib/reminder-queue";

export type QueueScope = "upcoming" | "overdue";

const emptySubscribe = () => () => {};
const useIsHydrated = () => useSyncExternalStore(emptySubscribe, () => true, () => false);

function storageKeyForToday(scope: QueueScope): string {
  const todayIst = isoDateIST(new Date());
  return `bs_fincorp_reminder_sent_${todayIst}_${scope}`;
}

function readSentIds(scope: QueueScope): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(storageKeyForToday(scope));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function writeSentIds(scope: QueueScope, ids: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKeyForToday(scope), JSON.stringify(Array.from(ids)));
  } catch {
    /* ignore quota errors */
  }
}

export function useReminderQueueSent(scope: QueueScope) {
  const hydrated = useIsHydrated();
  const [sentIds, setSentIds] = useState<Set<string>>(() =>
    typeof window !== "undefined" ? readSentIds(scope) : new Set()
  );

  const markSent = useCallback(
    (id: string) => {
      setSentIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        writeSentIds(scope, next);
        return next;
      });
    },
    [scope]
  );

  const resetSent = useCallback(() => {
    const empty = new Set<string>();
    setSentIds(empty);
    writeSentIds(scope, empty);
  }, [scope]);

  return {
    sentIds: hydrated ? sentIds : new Set<string>(),
    markSent,
    resetSent,
  };
}

export function ReminderQueueModal({
  scope,
  title,
  triggerLabel,
  items,
  dueTodayItems,
  sentIds,
  onMarkSent,
  onResetSent,
}: {
  scope: QueueScope;
  title: string;
  triggerLabel: string;
  items: QueueItem[];
  dueTodayItems?: QueueItem[];
  sentIds: Set<string>;
  onMarkSent: (id: string) => void;
  onResetSent: () => void;
}) {
  const features = useFeatures();
  const mounted = useIsHydrated();
  const [open, setOpen] = useState(false);
  const [onlyToday, setOnlyToday] = useState(false);
  const [channel, setChannel] = useState<"whatsapp" | "sms">(() =>
    features.whatsapp ? "whatsapp" : "sms"
  );
  const [index, setIndex] = useState(0);
  const [editedMessages, setEditedMessages] = useState<Record<string, string>>({});
  const [smsTarget] = useState<SmsTarget>(() => detectSmsTarget());

  const activeList = useMemo(() => {
    if (onlyToday && dueTodayItems) return dueTodayItems;
    return items;
  }, [onlyToday, dueTodayItems, items]);

  const effectiveChannel: "whatsapp" | "sms" =
    channel === "whatsapp" && !features.whatsapp
      ? "sms"
      : channel === "sms" && !features.sms
      ? "whatsapp"
      : channel;

  const sentCount = useMemo(
    () => activeList.filter((it) => sentIds.has(it.id)).length,
    [activeList, sentIds]
  );

  const safeIndex = activeList.length > 0 ? Math.min(index, activeList.length - 1) : 0;
  const current = activeList[safeIndex] ?? null;

  const openModal = () => {
    const firstUnsent = items.findIndex((it) => !sentIds.has(it.id));
    setOnlyToday(false);
    setIndex(firstUnsent >= 0 ? firstUnsent : 0);
    setOpen(true);
  };

  const closeModal = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, closeModal]);

  if ((!features.whatsapp && !features.sms) || items.length === 0) {
    return null;
  }

  const msgKey = current ? `${effectiveChannel}:${current.id}` : "";
  const defaultMsg = current
    ? effectiveChannel === "whatsapp"
      ? current.waMessage
      : current.smsMessage
    : "";
  const messageText = current ? editedMessages[msgKey] ?? defaultMsg : "";

  const waNumber = current ? toWhatsAppNumber(current.mobile) : null;
  const smsDigits = current ? normalizeMobile(current.mobile) : null;
  const sendUrl = current
    ? effectiveChannel === "whatsapp"
      ? waNumber
        ? buildWhatsAppUrl(waNumber, messageText)
        : null
      : smsDigits
      ? buildSmsUrl(smsDigits, messageText, smsTarget)
      : null
    : null;
  const displayMobile =
    effectiveChannel === "whatsapp"
      ? waNumber
        ? `+${waNumber}`
        : current?.mobile.trim() || "No valid number"
      : smsDigits
      ? `+91 ${smsDigits}`
      : current?.mobile.trim() || "No valid number";
  const smsParts = effectiveChannel === "sms" ? countSmsParts(messageText) : null;

  const advanceToNext = (justSentId?: string) => {
    if (activeList.length === 0) return;
    const updatedSent = new Set(sentIds);
    if (justSentId) updatedSent.add(justSentId);

    for (let i = safeIndex + 1; i < activeList.length; i++) {
      if (!updatedSent.has(activeList[i].id)) {
        setIndex(i);
        return;
      }
    }
    for (let i = 0; i < safeIndex; i++) {
      if (!updatedSent.has(activeList[i].id)) {
        setIndex(i);
        return;
      }
    }
    if (safeIndex + 1 < activeList.length) {
      setIndex(safeIndex + 1);
    }
  };

  const handleSendAndNext = () => {
    if (!current || !sendUrl) return;
    onMarkSent(current.id);
    if (effectiveChannel === "whatsapp") {
      window.open(sendUrl, "_blank", "noopener,noreferrer");
    } else {
      window.location.href = sendUrl;
    }
    advanceToNext(current.id);
  };

  const allDone = activeList.length > 0 && sentCount === activeList.length;
  const progressPct =
    activeList.length > 0 ? Math.round((sentCount / activeList.length) * 100) : 0;

  const modalContent = open && mounted && (
    <div className="fixed inset-0 z-[99999] flex items-start justify-center overflow-y-auto p-3 pt-5 sm:p-4 sm:pt-8">
      <div
        className="fixed inset-0 bg-zinc-950/70 backdrop-blur-sm transition-opacity animate-in fade-in duration-200"
        onClick={closeModal}
      />
      <div className="relative z-10 my-0 flex max-h-[calc(100dvh-2.5rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-2xl animate-in zoom-in-95 duration-150 sm:my-2">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-100 bg-white px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-bold text-zinc-900">{title}</h2>
              <Badge tone={allDone ? "green" : scope === "overdue" ? "red" : "amber"}>
                {sentCount}/{activeList.length} sent
              </Badge>
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              100% Free Queue Mode · Ek click mein next customer load hota jayega
            </p>
          </div>
          <button
            type="button"
            onClick={closeModal}
            aria-label="Close"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="min-w-0 flex-1 space-y-3.5 overflow-y-auto p-4 sm:p-5">
          {/* Progress Bar */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-zinc-700">
                Customer {activeList.length > 0 ? safeIndex + 1 : 0} of {activeList.length}
              </span>
              <span className="text-[11px] font-medium text-emerald-700">
                {progressPct}% completed today
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Controls: Channel Switcher & Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-zinc-100 p-1">
              {features.whatsapp && (
                <button
                  type="button"
                  onClick={() => setChannel("whatsapp")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    effectiveChannel === "whatsapp"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  <Icon name="whatsapp" size={13} /> WhatsApp
                </button>
              )}
              {features.sms && (
                <button
                  type="button"
                  onClick={() => setChannel("sms")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    effectiveChannel === "sms"
                      ? "bg-zinc-900 text-white shadow-xs"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  <Icon name="chat" size={13} /> SMS
                </button>
              )}
            </div>

            {dueTodayItems && dueTodayItems.length > 0 && dueTodayItems.length < items.length && (
              <div className="inline-flex rounded-lg bg-zinc-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setOnlyToday(false);
                    setIndex(0);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    !onlyToday ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-600"
                  }`}
                >
                  All 7 Days ({items.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOnlyToday(true);
                    setIndex(0);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    onlyToday ? "bg-white text-emerald-700 shadow-xs" : "text-zinc-600"
                  }`}
                >
                  Due Today ({dueTodayItems.length})
                </button>
              </div>
            )}
          </div>

          {allDone && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
              <span className="flex items-center gap-2 font-semibold">
                <Icon name="check" size={15} /> Sabhi {activeList.length} customers ko aaj reminder bheja ja chuka hai!
              </span>
              <button
                type="button"
                onClick={() => {
                  onResetSent();
                  setIndex(0);
                }}
                className="shrink-0 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100"
              >
                Reset
              </button>
            </div>
          )}

          {current ? (
            <>
              {/* Current Recipient Card */}
              <div className="flex items-center justify-between gap-3 rounded-xl bg-zinc-50 px-3.5 py-3 ring-1 ring-zinc-200">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-sm font-bold text-zinc-900">
                      {current.customerName || "—"}
                    </p>
                    <span className="font-mono text-[11px] text-zinc-400">{current.loanNo}</span>
                    {sentIds.has(current.id) && <Badge tone="green">Sent today ✓</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-zinc-500">
                    {displayMobile} · {current.vehicle || "Vehicle"}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-bold text-emerald-700">{inr(current.amount)}</p>
                  {current.penalty > 0 && (
                    <p className="text-[11px] font-semibold text-red-600">
                      +{inr(current.penalty)} penalty
                    </p>
                  )}
                  <p className="text-[11px] text-zinc-400">
                    {current.badgeLabel} · {formatDate(current.dueDate)}
                  </p>
                </div>
              </div>

              {/* Editable Message */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={`queue-msg-${scope}`}
                    className="text-xs font-medium text-zinc-600"
                  >
                    Message (editable)
                  </label>
                  <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600">
                    {smsParts
                      ? `${smsParts.length} chars · ${smsParts.parts} SMS`
                      : `${messageText.length} chars`}
                  </span>
                </div>
                <textarea
                  id={`queue-msg-${scope}`}
                  value={messageText}
                  onChange={(e) =>
                    setEditedMessages((prev) => ({
                      ...prev,
                      [msgKey]: e.target.value,
                    }))
                  }
                  rows={4}
                  className="w-full resize-y rounded-xl border border-zinc-300 bg-white px-3 py-2 font-sans text-xs leading-relaxed text-zinc-900 shadow-xs focus:border-emerald-500 focus:outline-2 focus:outline-emerald-600 sm:text-sm"
                />
              </div>

              {!sendUrl && (
                <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 ring-1 ring-red-200">
                  Is customer ka valid 10-digit mobile number record mein nahi hai. Next par skip karein.
                </p>
              )}

              {/* Quick Jump Queue List */}
              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-2.5">
                <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  <span>Queue ({activeList.length}) — click to jump</span>
                  {sentCount > 0 && (
                    <button
                      type="button"
                      onClick={onResetSent}
                      className="normal-case font-medium text-zinc-500 hover:text-zinc-800"
                    >
                      Clear sent ticks
                    </button>
                  )}
                </div>
                <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                  {activeList.map((item, idx) => {
                    const isCurrent = idx === safeIndex;
                    const isSent = sentIds.has(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setIndex(idx)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                          isCurrent
                            ? "bg-emerald-600 text-white shadow-xs"
                            : isSent
                            ? "bg-emerald-50/80 text-emerald-900 hover:bg-emerald-100/70"
                            : "bg-white text-zinc-700 hover:bg-zinc-100"
                        }`}
                      >
                        <span className="min-w-0 truncate font-medium">
                          {idx + 1}. {item.customerName || item.loanNo}
                          <span
                            className={`ml-1.5 text-[10px] ${
                              isCurrent ? "text-white/80" : "text-zinc-400"
                            }`}
                          >
                            {item.loanNo}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="font-semibold">{inr(item.amount)}</span>
                          {isSent && (
                            <span
                              className={`rounded px-1 py-0.5 text-[10px] font-bold ${
                                isCurrent
                                  ? "bg-white/20 text-white"
                                  : "bg-emerald-100 text-emerald-700"
                              }`}
                            >
                              ✓
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <p className="py-6 text-center text-sm text-zinc-500">Queue mein koi customer nahi hai.</p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex shrink-0 flex-col gap-2 border-t border-zinc-100 bg-zinc-50/90 px-4 py-3 sm:px-5">
          <button
            type="button"
            disabled={!current || !sendUrl}
            onClick={handleSendAndNext}
            className={`inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              effectiveChannel === "whatsapp"
                ? "bg-emerald-600 hover:bg-emerald-700"
                : "bg-zinc-900 hover:bg-zinc-800"
            }`}
          >
            <Icon name={effectiveChannel === "whatsapp" ? "whatsapp" : "chat"} size={16} />
            {effectiveChannel === "whatsapp"
              ? "Open WhatsApp & Next →"
              : "Open SMS & Next →"}
          </button>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={safeIndex <= 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              className="inline-flex h-8 flex-1 items-center justify-center rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
            >
              ← Prev
            </button>
            <button
              type="button"
              disabled={safeIndex >= activeList.length - 1}
              onClick={() => setIndex((i) => Math.min(activeList.length - 1, i + 1))}
              className="inline-flex h-8 flex-1 items-center justify-center rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
            >
              Skip / Next →
            </button>
            <button
              type="button"
              onClick={closeModal}
              className="inline-flex h-8 px-3 items-center justify-center rounded-lg text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700"
        title="Ek-ek karke sabhi customers ko bina API kharche ke reminder bhejein"
      >
        <Icon name={features.whatsapp ? "whatsapp" : "chat"} size={13} />
        <span>{triggerLabel}</span>
      </button>

      {mounted && open ? createPortal(modalContent, document.body) : null}
    </>
  );
}
