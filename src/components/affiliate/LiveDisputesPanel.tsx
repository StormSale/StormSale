import { useState } from "react";
import { AlertTriangle, ExternalLink, RefreshCw, Send } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card";
import {
  DISPUTE_REASONS,
  MAX_EVIDENCE_LINKS,
  createDispute,
  type DisputeReason,
} from "../../lib/disputesApi";
import { useLiveDisputes } from "../../hooks/useLiveDisputes";

const REASON_LABELS: Record<DisputeReason, string> = {
  unpaid_commission: "Unpaid commission",
  missing_attribution: "Missing attribution",
  incorrect_amount: "Incorrect amount",
  other: "Other",
};

interface LiveDisputesPanelProps {
  affiliate: string;
  /** Injectable for tests. */
  create?: typeof createDispute;
  list?: Parameters<typeof useLiveDisputes>[2];
}

/**
 * Affiliate dispute tickets backed by `/api/disputes` (#717). Each ticket
 * names an on-chain campaign id and the sale's transaction hash; the advertiser
 * resolves it from their dashboard on any device.
 */
export function LiveDisputesPanel({
  affiliate,
  create = createDispute,
  list,
}: LiveDisputesPanelProps) {
  const { state, refresh } = useLiveDisputes({ affiliate }, 15_000, list);
  const [campaignId, setCampaignId] = useState("");
  const [txHash, setTxHash] = useState("");
  const [reason, setReason] = useState<DisputeReason>("unpaid_commission");
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const ticket = await create({
        campaignId,
        affiliate,
        txHash,
        reason,
        description,
        evidenceLinks: evidence.split(/\s+/).filter(Boolean),
      });
      setFeedback({
        ok: true,
        text: `Dispute ${ticket.id} filed for campaign #${ticket.campaignId}.`,
      });
      setCampaignId("");
      setTxHash("");
      setDescription("");
      setEvidence("");
      refresh();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8" data-testid="live-disputes-panel">
      <Card className="lg:col-span-1">
        <CardHeader>
          <CardTitle className="text-lg font-bold flex items-center gap-2">
            <Send className="w-5 h-5 text-indigo-500" />
            File a dispute
          </CardTitle>
          <CardDescription className="text-xs">
            The campaign ID is checked on-chain before the ticket is filed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-3">
            <Input
              aria-label="On-chain campaign ID"
              placeholder="Campaign ID (e.g. 12)"
              inputMode="numeric"
              value={campaignId}
              onChange={(e) => setCampaignId(e.target.value)}
              required
            />
            <Input
              aria-label="Sale transaction hash"
              placeholder="64-character transaction hash"
              value={txHash}
              onChange={(e) => setTxHash(e.target.value)}
              required
            />
            <select
              aria-label="Dispute reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as DisputeReason)}
              className="w-full h-10 rounded-lg border border-slate-200 dark:border-zinc-700 bg-transparent px-3 text-sm"
            >
              {DISPUTE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {REASON_LABELS[r]}
                </option>
              ))}
            </select>
            <textarea
              aria-label="Description"
              placeholder="What went wrong?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full min-h-24 rounded-lg border border-slate-200 dark:border-zinc-700 bg-transparent p-3 text-sm"
              required
            />
            <textarea
              aria-label={`Evidence links (up to ${MAX_EVIDENCE_LINKS}, one per line)`}
              placeholder="https://… (one per line)"
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              className="w-full min-h-16 rounded-lg border border-slate-200 dark:border-zinc-700 bg-transparent p-3 text-sm"
            />
            {feedback && (
              <p
                role={feedback.ok ? "status" : "alert"}
                className={`text-xs font-medium ${feedback.ok ? "text-emerald-600" : "text-rose-600"}`}
              >
                {feedback.text}
              </p>
            )}
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Checking campaign on-chain…" : "Submit dispute"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-lg font-bold">Your disputes</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={refresh}>
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {state.status === "loading" && (
            <p role="status" className="text-sm text-zinc-500">
              Loading your disputes…
            </p>
          )}
          {state.status === "error" && (
            <p role="alert" className="text-sm text-rose-600 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              Disputes could not be loaded: {state.message}
            </p>
          )}
          {state.status === "ready" && state.disputes.length === 0 && (
            <p className="text-sm text-zinc-500">No disputes filed yet.</p>
          )}
          {state.status === "ready" && state.disputes.length > 0 && (
            <ul className="space-y-3">
              {state.disputes.map((d) => (
                <li
                  key={d.id}
                  data-testid={`live-dispute-${d.id}`}
                  className="p-4 rounded-xl border border-slate-200 dark:border-zinc-800 text-xs space-y-1"
                >
                  <div className="flex items-center gap-2 font-semibold">
                    <span data-testid={`live-dispute-status-${d.id}`}>{d.status}</span>
                    <span>· Campaign #{d.campaignId}</span>
                    <span>· {REASON_LABELS[d.reason]}</span>
                  </div>
                  <div className="font-mono break-all">Tx: {d.txHash}</div>
                  <p>{d.description}</p>
                  {d.evidenceLinks.map((link) => (
                    <a
                      key={link}
                      href={link}
                      target="_blank"
                      rel="noreferrer"
                      className="text-indigo-600 inline-flex items-center gap-1 mr-3"
                    >
                      Evidence <ExternalLink className="w-3 h-3" />
                    </a>
                  ))}
                  {d.resolutionNote && <p className="italic">Advertiser: {d.resolutionNote}</p>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
