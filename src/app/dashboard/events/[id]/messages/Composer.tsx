"use client";

import { useMemo, useState, useTransition } from "react";
import { EMAIL_CREDITS, SMS_CREDITS_PER_SEGMENT } from "@/lib/config";
import { previewBlast, sendBlast, type BlastInput, type Preview } from "./actions";

type Option = { id: string; name: string };
type SelectQuestion = { label: string; options: string[] };

// Mirrors blast_unit_cost in SQL so the organizer sees the cost while typing
function smsSegments(body: string) {
  const unicode = /[^\n\r\x20-\x7E]/.test(body);
  const len = [...body].length;
  if (unicode) return { unicode, segments: len <= 70 ? 1 : Math.ceil(len / 67) };
  return { unicode, segments: len <= 160 ? 1 : Math.ceil(len / 153) };
}

export function Composer({ eventId, ticketTypes, questions, ceremonies = [] }: { eventId: string; ticketTypes: Option[]; questions: SelectQuestion[]; ceremonies?: Option[] }) {
  const [channel, setChannel] = useState<"sms" | "email">("sms");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<BlastInput["segment"]["status"]>("confirmed");
  const [ticketTypeId, setTicketTypeId] = useState("");
  const [ceremonyId, setCeremonyId] = useState("");
  const [answer, setAnswer] = useState(""); // "label\u0000value"
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const input = useMemo<BlastInput>(() => {
    const [label, value] = answer ? answer.split("\u0000") : [];
    return {
      channel,
      subject,
      body,
      segment: {
        status,
        ...(ticketTypeId ? { ticket_type_id: ticketTypeId } : {}),
        ...(ceremonyId ? { ceremony_id: ceremonyId } : {}),
        ...(label && value ? { answer: { label, value } } : {}),
      },
    };
  }, [channel, subject, body, status, ticketTypeId, ceremonyId, answer]);

  // Any change invalidates the last preview
  const change = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setPreview(null);
    setResult(null);
  };

  const sms = smsSegments(body);
  const perMessage = channel === "sms" ? sms.segments * SMS_CREDITS_PER_SEGMENT : EMAIL_CREDITS;

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(["sms", "email"] as const).map((c) => (
          <button key={c} type="button" onClick={() => change(setChannel)(c)} className={channel === c ? "btn-primary" : "btn-ghost"}>
            {c === "sms" ? "SMS" : "Email"}
          </button>
        ))}
      </div>

      <div className={`grid gap-3 ${ceremonies.length ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
        {ceremonies.length > 0 && (
          <div>
            <label className="label" htmlFor="ceremony">Ceremony</label>
            <select className="field" id="ceremony" value={ceremonyId} onChange={(e) => change(setCeremonyId)(e.target.value)}>
              <option value="">Whole event</option>
              {ceremonies.map((c) => <option key={c.id} value={c.id}>Guests coming to the {c.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="status">Send to</label>
          <select className="field" id="status" value={status} onChange={(e) => change(setStatus)(e.target.value as typeof status)}>
            <option value="confirmed">All confirmed guests</option>
            <option value="not_checked_in">{ceremonyId ? "Confirmed, not checked in there" : "Confirmed, not checked in"}</option>
            <option value="checked_in">{ceremonyId ? "Checked in there" : "Checked in"}</option>
            <option value="pending">Payment pending</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="ticketType">Ticket type</label>
          <select className="field" id="ticketType" value={ticketTypeId} onChange={(e) => change(setTicketTypeId)(e.target.value)}>
            <option value="">Any ticket</option>
            {ticketTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="answer">Who answered</label>
          <select className="field" id="answer" value={answer} onChange={(e) => change(setAnswer)(e.target.value)}>
            <option value="">Anyone</option>
            {questions.map((q) => (
              <optgroup key={q.label} label={q.label}>
                {q.options.map((o) => <option key={o} value={`${q.label}\u0000${o}`}>{o}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      {channel === "email" && (
        <div>
          <label className="label" htmlFor="subject">Subject</label>
          <input className="field" id="subject" value={subject} maxLength={150} onChange={(e) => change(setSubject)(e.target.value)} placeholder="Parking update for Saturday" />
        </div>
      )}
      <div>
        <label className="label" htmlFor="body">Message</label>
        <textarea
          className="field min-h-32"
          id="body"
          value={body}
          maxLength={2000}
          onChange={(e) => change(setBody)(e.target.value)}
          placeholder={channel === "sms" ? "Hi {name}, the bus to the venue leaves Ikeja at 2pm sharp." : "Hi {name},\n\nA quick update before Saturday…"}
        />
        <p className="mt-1 text-xs text-muted">
          {"{name}"} becomes each guest&apos;s first name.{" "}
          {channel === "sms" && (
            <>
              {[...body].length} characters · {sms.segments} SMS{sms.segments > 1 ? " parts" : ""}
              {sms.unicode && " (special characters like ẹ, ọ or emoji make SMS shorter)"} ·{" "}
            </>
          )}
          {perMessage} credit{perMessage > 1 ? "s" : ""} per guest
        </p>
      </div>

      {preview && !preview.ok && <p className="text-sm text-danger" role="alert">{preview.error}</p>}
      {preview?.ok && (
        <div className="rounded-xl bg-canvas p-3 text-sm">
          <strong>{preview.recipients}</strong> guest{preview.recipients === 1 ? "" : "s"} · costs <strong>{preview.cost.toLocaleString("en-NG")}</strong> credits · you have{" "}
          {preview.balance.toLocaleString("en-NG")}
          {preview.cost > preview.balance && <span className="ml-1 font-semibold text-danger">— top up first</span>}
        </div>
      )}
      {result && <p className="rounded-xl bg-brand-soft p-3 text-sm font-medium text-brand-dark">{result}</p>}

      <div className="flex gap-2">
        <button
          type="button"
          className="btn-ghost"
          disabled={pending || !body.trim()}
          onClick={() => startTransition(async () => setPreview(await previewBlast(eventId, input)))}
        >
          Preview audience & cost
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={pending || !preview?.ok || preview.recipients === 0 || preview.cost > preview.balance}
          onClick={() => {
            if (!preview?.ok || !confirm(`Send to ${preview.recipients} guests for ${preview.cost} credits?`)) return;
            startTransition(async () => {
              const res = await sendBlast(eventId, input);
              if (!res.ok) return setPreview({ ok: false, error: res.error });
              setPreview(null);
              setBody("");
              setSubject("");
              setResult(`Sending to ${res.recipients} guests (${res.cost} credits).`);
            });
          }}
        >
          {pending ? "Working…" : "Send"}
        </button>
      </div>
    </div>
  );
}
