import React, { useState } from 'react';
import { Copy, Sparkles } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';

type FollowUpKind = 'quote' | 'lead' | 'payment';

/**
 * AI assist panel: next-actions summary + follow-up draft generator.
 * Drafts are never auto-sent — the user reviews, edits and sends manually.
 */
export const JobAiPanel: React.FC<{ jobId: string }> = ({ jobId }) => {
  const [kind, setKind] = useState<FollowUpKind>('quote');
  const [busy, setBusy] = useState<'actions' | 'draft' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async (which: 'actions' | 'draft') => {
    setBusy(which);
    setError(null);
    setCopied(false);
    try {
      if (which === 'actions') {
        const res = await apiFetch<{ summary: string }>(`/jobs/${jobId}/ai/next-actions`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        setSummary(res.summary);
      } else {
        const res = await apiFetch<{ draft: string }>(`/jobs/${jobId}/ai/follow-up-draft`, {
          method: 'POST',
          body: JSON.stringify({ kind }),
        });
        setDraft(res.draft);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-1.5 border-b border-slate-100 pb-2 mb-3">
        <Sparkles className="h-4 w-4 text-amber-600" />
        AI Assist
      </h2>
      <p className="text-xs text-slate-500 mb-3">
        AI helps draft and summarise. It never sends messages or approves STC claims — you review
        and decide.
      </p>
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 mb-3">
          {error}
        </div>
      )}
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => run('actions')}
        className="w-full rounded-md bg-[#0B1F3A] px-3 py-2 text-xs font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
      >
        {busy === 'actions' ? 'Thinking…' : 'AI next actions for this job'}
      </button>
      {summary && (
        <pre className="mt-3 whitespace-pre-wrap rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-800 font-sans">
          {summary}
        </pre>
      )}
      <div className="mt-4 border-t border-slate-100 pt-3 space-y-2">
        <label htmlFor="ai-follow-up-draft" className="block text-xs font-semibold text-slate-700">Follow-up draft</label>
        <select id="ai-follow-up-draft"
          value={kind}
          onChange={(e) => setKind(e.target.value as FollowUpKind)}
          className="w-full rounded-md border border-slate-300 px-2 py-2 text-xs bg-white"
        >
          <option value="quote">Quote follow-up</option>
          <option value="lead">Lead follow-up</option>
          <option value="payment">Payment reminder</option>
        </select>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => run('draft')}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          {busy === 'draft' ? 'Drafting…' : 'Generate draft (not sent)'}
        </button>
        {draft && (
          <>
            <textarea aria-label="Follow-up draft text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={7}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(draft);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
            >
              <Copy className="h-3.5 w-3.5" />
              {copied ? 'Copied' : 'Copy draft'}
            </button>
            <p className="text-[11px] text-slate-500">
              Draft only — review and edit, then send it yourself. Nothing is auto-sent.
            </p>
          </>
        )}
      </div>
    </div>
  );
};
