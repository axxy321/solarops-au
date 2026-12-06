// SolarOps AU AI assist (Inception Labs).
//
// - Mercury Decide (vision) for evidence-photo QC: structured verdict only.
// - Mercury-3 (text) for follow-up drafts and next-actions summaries.
//
// Honesty rules enforced here and in the UI:
// - AI QC is an assist, never an STC approval. Human sign-off is required.
// - Drafts are never auto-sent; the user reviews and sends manually.
// - Without INCEPTION_API_KEY every feature reports not-configured.
// The API key is read from the environment only and never logged/returned.

export const AI_DISCLAIMER =
  'AI assist only — not an STC/CER approval. A person must review the evidence and sign off before submission.';

export class AiNotConfiguredError extends Error {
  code = 'AI_NOT_CONFIGURED';
  constructor() {
    super('AI features are not configured on the server yet.');
  }
}

export class AiUpstreamError extends Error {
  code = 'AI_UPSTREAM_ERROR';
  constructor() {
    super('AI provider request failed. Please try again shortly.');
  }
}

export function aiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean((env.INCEPTION_API_KEY || '').trim());
}

function apiKey(env: NodeJS.ProcessEnv): string {
  const key = (env.INCEPTION_API_KEY || '').trim();
  if (!key) throw new AiNotConfiguredError();
  return key;
}

type FetchFn = typeof fetch;

async function inceptionPost(
  path: string,
  body: unknown,
  env: NodeJS.ProcessEnv,
  fetchFn: FetchFn
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchFn(`https://api.inceptionlabs.ai${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey(env)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    if (err instanceof AiNotConfiguredError) throw err;
    throw new AiUpstreamError();
  }
  if (!res.ok) throw new AiUpstreamError();
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    throw new AiUpstreamError();
  }
}

// --- Mercury-3 text ---------------------------------------------------------

export async function mercuryChat(
  system: string,
  user: string,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchFn = fetch
): Promise<string> {
  const data = await inceptionPost(
    '/v1/chat/completions',
    {
      model: 'mercury-3',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    },
    env,
    fetchFn
  );
  const choices = data.choices as Array<{ message?: { content?: unknown } }> | undefined;
  const content = choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new AiUpstreamError();
  return content.trim();
}

// --- Mercury Decide photo QC ------------------------------------------------

export type AiQcVerdict = 'pass' | 'warn' | 'fail';

export interface AiQcResult {
  verdict: AiQcVerdict;
  reasons: string[];
  checks: {
    categoryMatch: number | null;
    labellingVisible: number | null;
    serialLegible: number | null;
    imageQuality: number | null;
  };
  confidence: number | null;
  disclaimer: string;
  humanSignOffRequired: true;
  autoApproved: false;
}

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  ROOF: 'solar panels installed on a roof',
  MID_INSTALL: 'solar/battery installation in progress on site',
  TESTING: 'electrical testing or commissioning equipment/readings',
  INSTALLER_SELFIE: 'an installer person visible on site (selfie with the installation)',
  SWITCHBOARD: 'an electrical switchboard / meter box, ideally showing labels',
  SERIAL_LABEL: 'a close-up equipment serial/model label',
  COMMISSIONING: 'completed commissioned solar/battery system',
  INSTALLER_SETUP: 'installer setting up at the start of a battery install',
  INSTALLER_MID: 'installer mid-installation of a battery system',
  INSTALLER_COMMISSIONING: 'installer commissioning a battery system',
  COMPLETION: 'completed solar/battery installation',
  LABELLING_METER_BOX: 'battery/solar labelling on a meter box',
  LABELLING_SWITCHBOARD: 'labelling inside a switchboard cover',
  LABELLING_BATTERY: 'labelling on the front/sides of a battery',
};

function noul(answers: Record<string, unknown>, name: string): number | null {
  const a = answers[name] as { noul?: unknown } | undefined;
  return typeof a?.noul === 'number' ? a.noul : null;
}

export function buildPhotoQcRequest(category: string, mime: string, base64: string) {
  const expected = CATEGORY_DESCRIPTIONS[category] || category.replace(/_/g, ' ').toLowerCase();
  return {
    model: 'mercury-decide',
    state: [
      {
        type: 'text',
        text: `Evidence photo uploaded for an Australian solar/battery job under category ${category} (expected: ${expected}). Assess only what is visible in the image.`,
      },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${base64}` } },
    ],
    questions: {
      verdict: {
        type: 'choice',
        instructions:
          'As compliance evidence for this category, is this photo usable? pass = clearly shows the expected subject and is legible; warn = usable but imperfect (angle, glare, partial); fail = wrong subject, unreadable, or not evidence.',
        criteria: {
          pass: 'Clearly shows the expected subject, legible, usable as evidence',
          warn: 'Shows the subject but imperfect: glare, angle, blur or partial framing',
          fail: 'Wrong subject, unreadable, or not usable as evidence',
        },
      },
      category_match: {
        type: 'noul',
        instructions: `Does the image show ${expected}?`,
      },
      labelling_visible: {
        type: 'noul',
        instructions:
          'Are equipment/compliance labels visible in the image (e.g. battery, switchboard or meter-box labelling)?',
      },
      serial_legible: {
        type: 'noul',
        instructions: 'Is a serial number or model label readable in the image?',
      },
      image_quality: {
        type: 'score',
        instructions: 'How clear and usable is this image as evidence?',
        criteria: ['Unreadable / very blurry', 'Poor but recognisable', 'Clear and legible'],
      },
    },
  };
}

export function interpretPhotoQc(category: string, data: Record<string, unknown>): AiQcResult {
  const answers = (data.answers || {}) as Record<string, unknown>;
  const verdictAnswer = answers.verdict as
    | { choice?: unknown; confidence?: unknown }
    | undefined;
  let verdict: AiQcVerdict =
    verdictAnswer?.choice === 'pass' || verdictAnswer?.choice === 'warn' || verdictAnswer?.choice === 'fail'
      ? verdictAnswer.choice
      : 'warn';
  const checks = {
    categoryMatch: noul(answers, 'category_match'),
    labellingVisible: noul(answers, 'labelling_visible'),
    serialLegible: noul(answers, 'serial_legible'),
    imageQuality:
      typeof (answers.image_quality as { score?: unknown } | undefined)?.score === 'number'
        ? ((answers.image_quality as { score: number }).score)
        : null,
  };
  const reasons: string[] = [];

  if (checks.categoryMatch !== null && checks.categoryMatch < 0.35) {
    verdict = 'fail';
    reasons.push(`Image may not match the ${category} category — re-take or re-categorise.`);
  } else if (checks.categoryMatch !== null && checks.categoryMatch < 0.65) {
    if (verdict === 'pass') verdict = 'warn';
    reasons.push(`Category match is uncertain for ${category} — a person should confirm.`);
  }
  if (category === 'SERIAL_LABEL' && checks.serialLegible !== null && checks.serialLegible < 0.5) {
    verdict = 'fail';
    reasons.push('Serial/model label does not look legible — re-take a close-up without glare.');
  }
  if (
    ['SWITCHBOARD', 'LABELLING_METER_BOX', 'LABELLING_SWITCHBOARD', 'LABELLING_BATTERY'].includes(category) &&
    checks.labellingVisible !== null &&
    checks.labellingVisible < 0.5
  ) {
    if (verdict === 'pass') verdict = 'warn';
    reasons.push('Labelling is not clearly visible — check CER labelling photo requirements.');
  }
  if (checks.imageQuality !== null && checks.imageQuality < 0.8) {
    verdict = 'fail';
    reasons.push('Image quality looks too poor to use as evidence.');
  } else if (checks.imageQuality !== null && checks.imageQuality < 1.4 && verdict === 'pass') {
    verdict = 'warn';
    reasons.push('Image quality is marginal — consider a clearer re-take.');
  }
  if (reasons.length === 0) {
    reasons.push(
      verdict === 'pass'
        ? 'Photo looks consistent with its category and legible.'
        : 'Photo needs a human check before it is relied on as evidence.'
    );
  }

  return {
    verdict,
    reasons,
    checks,
    confidence: typeof verdictAnswer?.confidence === 'number' ? verdictAnswer.confidence : null,
    disclaimer: AI_DISCLAIMER,
    humanSignOffRequired: true,
    autoApproved: false,
  };
}

export async function runPhotoQc(
  category: string,
  mime: string,
  bytes: Buffer,
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchFn = fetch
): Promise<AiQcResult> {
  const data = await inceptionPost(
    '/v1/decisions',
    buildPhotoQcRequest(category, mime, bytes.toString('base64')),
    env,
    fetchFn
  );
  return interpretPhotoQc(category, data);
}

// --- Drafts / summaries (context builders keep PII minimal) -----------------

export type FollowUpKind = 'quote' | 'lead' | 'payment';

export function followUpPrompt(kind: FollowUpKind, context: Record<string, unknown>): string {
  const goal =
    kind === 'quote'
      ? 'a polite follow-up on a solar/battery quote that has not been accepted yet'
      : kind === 'payment'
        ? 'a polite reminder about an outstanding invoice balance'
        : 'a friendly first follow-up to a new solar/battery lead';
  return [
    `Write ${goal} for an Australian solar installer to send to their customer.`,
    'Short (under 120 words), plain Australian English, one clear next step, no pressure tactics, no invented prices, dates or promises beyond the context.',
    'Output only the message draft, ready for the installer to review and edit before sending.',
    `Context: ${JSON.stringify(context)}`,
  ].join('\n');
}

export function nextActionsPrompt(context: Record<string, unknown>): string {
  return [
    'You are an operations assistant for an Australian solar/battery installer.',
    'From this job record summary, list the next actions in priority order as short bullet points (max 7).',
    'Only use facts in the summary; flag missing evidence/documents/DNSP/STC steps explicitly. No invented dates, amounts or approvals.',
    `Job summary: ${JSON.stringify(context)}`,
  ].join('\n');
}
