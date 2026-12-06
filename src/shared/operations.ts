/**
 * Pure operational domain helpers (no I/O, no ambient clock unless a caller
 * omits `now`): lead follow-ups, communication logs, crew scheduling,
 * inventory, DNSP/STC/scheme deadline queues, design checks,
 * service/warranty, reporting aggregates and member-management policy.
 *
 * Conventions shared by every helper here:
 * - Inputs are structural/minimal so DB rows and API payloads both fit;
 *   snake_case adapters are provided where an existing row shape exists.
 * - Date-only values (`YYYY-MM-DD`) are calendar dates: due today is not
 *   overdue, due yesterday is 1 day overdue. Datetimes are instants.
 * - Money is AUD, rounded to cents with the shared `round2`. Invalid or
 *   negative money/quantities are reported (or treated as 0 in aggregates)
 *   rather than silently producing NaN totals.
 * - Nothing here asserts a regulatory limit. Thresholds that depend on a
 *   DNSP, inverter datasheet or company policy are caller-supplied options;
 *   defaults are operational warning levels only.
 */
import { round2 } from './compliance.ts';
import {
  JOB_STAGE_ORDER,
  type DnspStatus,
  type InvoiceStatus,
  type JobStatus,
  type PhaseType,
  type ServiceStatus,
  type ServiceType,
  type StcClaimStatus,
  type UserRole,
} from './types.ts';

const DAY_MS = 86_400_000;

export interface OperationsIssue {
  code: string;
  message: string;
  field?: string;
}

function issue(code: string, message: string, field?: string): OperationsIssue {
  return field ? { code, message, field } : { code, message };
}

function money(n: number): number {
  const r = round2(n);
  return r === 0 ? 0 : r; // avoid -0
}

function roundTo(n: number, places: number): number {
  const factor = 10 ** places;
  return Math.round((n + Number.EPSILON) * factor) / factor;
}

function nonNegative(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

function isValidNonNegative(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Milliseconds for an ISO date/datetime, or null when unparseable. */
function parseMs(value: string | Date | null | undefined): number | null {
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  const m = DATE_ONLY_RE.exec(text);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const t = Date.UTC(y, mo - 1, d);
    const back = new Date(t);
    // Reject rollovers such as 2026-02-30.
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
    return t;
  }
  const t = Date.parse(text);
  return Number.isFinite(t) ? t : null;
}

function isDateOnly(value: string | Date | null | undefined): boolean {
  return typeof value === 'string' && DATE_ONLY_RE.test(value.trim());
}

function nowMs(now: Date | string | undefined): number {
  const parsed = parseMs(now ?? new Date());
  return parsed ?? Date.now();
}

/** Whole days from `now` to a due value; negative when past due. */
function daysUntilDue(due: string | Date | null | undefined, now: number): number | null {
  const dueMs = parseMs(due);
  if (dueMs === null) return null;
  if (isDateOnly(due)) {
    const nowDate = new Date(now);
    const todayUtc = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
    return Math.round((dueMs - todayUtc) / DAY_MS);
  }
  const diff = dueMs - now;
  if (diff === 0) return 0;
  return Math.sign(diff) * Math.ceil(Math.abs(diff) / DAY_MS);
}

function isPastDue(due: string | Date | null | undefined, now: number): boolean {
  const days = daysUntilDue(due, now);
  if (days === null) return false;
  if (isDateOnly(due)) return days < 0;
  const dueMs = parseMs(due);
  return dueMs !== null && dueMs < now;
}

/** Whole days elapsed since `from` (never negative); null when unparseable. */
function ageInDays(from: string | Date | null | undefined, now: number): number | null {
  const fromMs = parseMs(from);
  if (fromMs === null) return null;
  if (isDateOnly(from)) {
    const days = daysUntilDue(from, now);
    return days === null ? null : Math.max(0, -days);
  }
  return Math.max(0, Math.floor((now - fromMs) / DAY_MS));
}

// ---------------------------------------------------------------------------
// 1. Lead tasks / follow-ups
// ---------------------------------------------------------------------------

export type LeadTaskStatus = 'OPEN' | 'DONE' | 'CANCELLED';
export type LeadTaskPriority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type LeadTaskDueState = 'OVERDUE' | 'DUE_SOON' | 'UPCOMING' | 'DONE' | 'CANCELLED' | 'INVALID_DATE';

export interface LeadTask {
  id: string;
  jobId?: string | null;
  customerId?: string | null;
  title?: string;
  status: LeadTaskStatus;
  dueAt: string;
  priority?: LeadTaskPriority;
  assignedToId?: string | null;
  completedAt?: string | null;
}

export interface LeadTaskClassification {
  task: LeadTask;
  state: LeadTaskDueState;
  /** Signed whole days until due (negative = overdue); null if unparseable. */
  daysUntilDue: number | null;
  isOverdue: boolean;
  isDueSoon: boolean;
}

const PRIORITY_RANK: Record<LeadTaskPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

export function classifyLeadTask(
  task: LeadTask,
  now: Date | string = new Date(),
  options: { dueSoonDays?: number } = {}
): LeadTaskClassification {
  const at = nowMs(now);
  const days = daysUntilDue(task.dueAt, at);
  if (task.status === 'DONE' || task.status === 'CANCELLED') {
    return { task, state: task.status, daysUntilDue: days, isOverdue: false, isDueSoon: false };
  }
  if (days === null) {
    return { task, state: 'INVALID_DATE', daysUntilDue: null, isOverdue: false, isDueSoon: false };
  }
  const overdue = isPastDue(task.dueAt, at);
  const dueSoonDays = options.dueSoonDays ?? 1;
  const dueSoon = !overdue && days <= dueSoonDays;
  return {
    task,
    state: overdue ? 'OVERDUE' : dueSoon ? 'DUE_SOON' : 'UPCOMING',
    daysUntilDue: days,
    isOverdue: overdue,
    isDueSoon: dueSoon,
  };
}

export function isLeadTaskOverdue(task: LeadTask, now: Date | string = new Date()): boolean {
  return classifyLeadTask(task, now).isOverdue;
}

/** Open tasks, most overdue / soonest due first; priority breaks due ties. */
export function leadTaskQueue(
  tasks: LeadTask[],
  now: Date | string = new Date(),
  options: { dueSoonDays?: number; assignedToId?: string } = {}
): LeadTaskClassification[] {
  return tasks
    .filter((t) => t.status === 'OPEN')
    .filter((t) => !options.assignedToId || t.assignedToId === options.assignedToId)
    .map((t) => classifyLeadTask(t, now, options))
    .sort((a, b) => {
      const da = a.daysUntilDue ?? Number.POSITIVE_INFINITY;
      const db = b.daysUntilDue ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return PRIORITY_RANK[a.task.priority ?? 'NORMAL'] - PRIORITY_RANK[b.task.priority ?? 'NORMAL'];
    });
}

export function leadTaskSummary(
  tasks: LeadTask[],
  now: Date | string = new Date(),
  options: { dueSoonDays?: number } = {}
): { open: number; overdue: number; dueSoon: number; upcoming: number; done: number; cancelled: number; invalidDate: number } {
  const summary = { open: 0, overdue: 0, dueSoon: 0, upcoming: 0, done: 0, cancelled: 0, invalidDate: 0 };
  for (const task of tasks) {
    const c = classifyLeadTask(task, now, options);
    if (task.status === 'OPEN') summary.open += 1;
    if (c.state === 'OVERDUE') summary.overdue += 1;
    else if (c.state === 'DUE_SOON') summary.dueSoon += 1;
    else if (c.state === 'UPCOMING') summary.upcoming += 1;
    else if (c.state === 'DONE') summary.done += 1;
    else if (c.state === 'CANCELLED') summary.cancelled += 1;
    else summary.invalidDate += 1;
  }
  return summary;
}

/** Next follow-up instant `intervalDays` after last contact; null if invalid. */
export function computeFollowUpDueAt(lastContactAt: string | Date, intervalDays: number): string | null {
  const from = parseMs(lastContactAt);
  if (from === null || !Number.isFinite(intervalDays) || intervalDays <= 0) return null;
  return new Date(from + intervalDays * DAY_MS).toISOString();
}

// ---------------------------------------------------------------------------
// 2. Communication log
// ---------------------------------------------------------------------------

export type CommunicationChannel = 'CALL' | 'SMS' | 'EMAIL' | 'NOTE' | 'MEETING';
export type CommunicationDirection = 'INBOUND' | 'OUTBOUND' | 'INTERNAL';

export const COMMUNICATION_CHANNELS: CommunicationChannel[] = ['CALL', 'SMS', 'EMAIL', 'NOTE', 'MEETING'];
export const COMMUNICATION_DIRECTIONS: CommunicationDirection[] = ['INBOUND', 'OUTBOUND', 'INTERNAL'];

export interface CommunicationLogInput {
  jobId?: string | null;
  customerId?: string | null;
  channel: CommunicationChannel;
  direction: CommunicationDirection;
  subject?: string | null;
  body: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
  occurredAt: string;
  durationSeconds?: number | null;
  followUpAt?: string | null;
  authorId?: string | null;
}

export interface NormalizedCommunicationLog {
  jobId: string | null;
  customerId: string | null;
  channel: CommunicationChannel;
  direction: CommunicationDirection;
  subject: string;
  body: string;
  contactEmail: string | null;
  contactPhone: string | null;
  occurredAt: string;
  durationSeconds: number | null;
  followUpAt: string | null;
  authorId: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateCommunicationLog(
  input: CommunicationLogInput,
  now: Date | string = new Date(),
  options: { maxBodyLength?: number; futureToleranceMinutes?: number } = {}
): { valid: boolean; errors: OperationsIssue[]; value: NormalizedCommunicationLog | null } {
  const errors: OperationsIssue[] = [];
  const channel = input?.channel;
  const direction = input?.direction;
  const body = typeof input?.body === 'string' ? input.body.trim() : '';
  const subject = typeof input?.subject === 'string' ? input.subject.trim() : '';
  const jobId = typeof input?.jobId === 'string' && input.jobId.trim() ? input.jobId.trim() : null;
  const customerId = typeof input?.customerId === 'string' && input.customerId.trim() ? input.customerId.trim() : null;
  const contactEmail =
    typeof input?.contactEmail === 'string' && input.contactEmail.trim() ? input.contactEmail.trim().toLowerCase() : null;
  const contactPhone =
    typeof input?.contactPhone === 'string' && input.contactPhone.trim() ? input.contactPhone.trim() : null;

  if (!COMMUNICATION_CHANNELS.includes(channel)) {
    errors.push(issue('INVALID_CHANNEL', `Channel must be one of ${COMMUNICATION_CHANNELS.join(', ')}.`, 'channel'));
  }
  if (!COMMUNICATION_DIRECTIONS.includes(direction)) {
    errors.push(issue('INVALID_DIRECTION', `Direction must be one of ${COMMUNICATION_DIRECTIONS.join(', ')}.`, 'direction'));
  }
  if (!jobId && !customerId) {
    errors.push(issue('MISSING_LINK', 'A communication must be linked to a job or a customer.', 'jobId'));
  }
  if (!body) errors.push(issue('BODY_REQUIRED', 'Communication body is required.', 'body'));
  const maxBody = options.maxBodyLength ?? 5000;
  if (body.length > maxBody) {
    errors.push(issue('BODY_TOO_LONG', `Communication body must be at most ${maxBody} characters.`, 'body'));
  }
  if (channel === 'NOTE' && direction !== 'INTERNAL') {
    errors.push(issue('NOTE_MUST_BE_INTERNAL', 'Notes are internal records.', 'direction'));
  }
  if ((channel === 'CALL' || channel === 'SMS' || channel === 'EMAIL') && direction === 'INTERNAL') {
    errors.push(issue('DIRECTION_NOT_ALLOWED', `${channel} entries must be inbound or outbound.`, 'direction'));
  }
  if (channel === 'EMAIL') {
    if (!subject) errors.push(issue('SUBJECT_REQUIRED', 'Email entries need a subject.', 'subject'));
    if (!contactEmail || !EMAIL_RE.test(contactEmail)) {
      errors.push(issue('INVALID_EMAIL', 'Email entries need a valid contact email.', 'contactEmail'));
    }
  } else if (contactEmail && !EMAIL_RE.test(contactEmail)) {
    errors.push(issue('INVALID_EMAIL', 'Contact email is not a valid email address.', 'contactEmail'));
  }
  if (channel === 'CALL' || channel === 'SMS') {
    const digits = (contactPhone ?? '').replace(/\D/g, '');
    if (!contactPhone || digits.length < 8 || !/^[+0-9][0-9\s()\-]*$/.test(contactPhone)) {
      errors.push(issue('INVALID_PHONE', `${channel} entries need a valid contact phone number.`, 'contactPhone'));
    }
  }
  const occurredMs = parseMs(input?.occurredAt);
  if (occurredMs === null) {
    errors.push(issue('INVALID_OCCURRED_AT', 'Occurred-at must be a valid date/time.', 'occurredAt'));
  } else {
    const toleranceMs = (options.futureToleranceMinutes ?? 5) * 60_000;
    if (occurredMs > nowMs(now) + toleranceMs) {
      errors.push(issue('OCCURRED_IN_FUTURE', 'Occurred-at cannot be in the future.', 'occurredAt'));
    }
  }
  const duration = input?.durationSeconds ?? null;
  if (duration !== null) {
    if (!Number.isInteger(duration) || duration < 0 || duration > 86_400) {
      errors.push(issue('INVALID_DURATION', 'Duration must be whole seconds between 0 and 86400.', 'durationSeconds'));
    } else if (channel !== 'CALL' && duration > 0) {
      errors.push(issue('DURATION_CALL_ONLY', 'Only call entries carry a duration.', 'durationSeconds'));
    }
  }
  let followUpAt: string | null = null;
  if (input?.followUpAt) {
    const followMs = parseMs(input.followUpAt);
    if (followMs === null) {
      errors.push(issue('INVALID_FOLLOW_UP_AT', 'Follow-up time must be a valid date/time.', 'followUpAt'));
    } else if (occurredMs !== null && followMs < occurredMs) {
      errors.push(issue('FOLLOW_UP_BEFORE_OCCURRED', 'Follow-up cannot be before the communication.', 'followUpAt'));
    } else {
      followUpAt = new Date(followMs).toISOString();
    }
  }

  if (errors.length > 0 || occurredMs === null) return { valid: false, errors, value: null };
  return {
    valid: true,
    errors,
    value: {
      jobId,
      customerId,
      channel,
      direction,
      subject,
      body,
      contactEmail,
      contactPhone,
      occurredAt: new Date(occurredMs).toISOString(),
      durationSeconds: duration,
      followUpAt,
      authorId: typeof input.authorId === 'string' && input.authorId.trim() ? input.authorId.trim() : null,
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Crew scheduling conflicts
// ---------------------------------------------------------------------------

export type CrewAssignmentStatus = 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';

export interface CrewAssignment {
  id: string;
  memberId: string;
  jobId: string;
  startsAt: string;
  endsAt: string;
  status?: CrewAssignmentStatus;
  role?: string;
}

export interface CrewConflict {
  memberId: string;
  firstAssignmentId: string;
  secondAssignmentId: string;
  overlapStartsAt: string;
  overlapEndsAt: string;
}

export function validateCrewAssignment(assignment: CrewAssignment): OperationsIssue[] {
  const errors: OperationsIssue[] = [];
  if (!assignment?.memberId?.trim()) errors.push(issue('MEMBER_REQUIRED', 'Crew member is required.', 'memberId'));
  if (!assignment?.jobId?.trim()) errors.push(issue('JOB_REQUIRED', 'Job is required.', 'jobId'));
  const start = parseMs(assignment?.startsAt);
  const end = parseMs(assignment?.endsAt);
  if (start === null) errors.push(issue('INVALID_START', 'Start time must be a valid date/time.', 'startsAt'));
  if (end === null) errors.push(issue('INVALID_END', 'End time must be a valid date/time.', 'endsAt'));
  if (start !== null && end !== null && end <= start) {
    errors.push(issue('END_NOT_AFTER_START', 'End time must be after start time.', 'endsAt'));
  }
  return errors;
}

function overlaps(a: CrewAssignment, b: CrewAssignment): CrewConflict | null {
  if (a.memberId !== b.memberId) return null;
  if (a.status === 'CANCELLED' || b.status === 'CANCELLED') return null;
  const aStart = parseMs(a.startsAt);
  const aEnd = parseMs(a.endsAt);
  const bStart = parseMs(b.startsAt);
  const bEnd = parseMs(b.endsAt);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) return null;
  if (aEnd <= aStart || bEnd <= bStart) return null;
  // Half-open [start, end): back-to-back assignments do not conflict.
  const overlapStart = Math.max(aStart, bStart);
  const overlapEnd = Math.min(aEnd, bEnd);
  if (overlapStart >= overlapEnd) return null;
  return {
    memberId: a.memberId,
    firstAssignmentId: a.id,
    secondAssignmentId: b.id,
    overlapStartsAt: new Date(overlapStart).toISOString(),
    overlapEndsAt: new Date(overlapEnd).toISOString(),
  };
}

/** Every overlapping pair for the same crew member (cancelled excluded). */
export function detectCrewConflicts(assignments: CrewAssignment[]): CrewConflict[] {
  const conflicts: CrewConflict[] = [];
  for (let i = 0; i < assignments.length; i += 1) {
    for (let j = i + 1; j < assignments.length; j += 1) {
      const conflict = overlaps(assignments[i], assignments[j]);
      if (conflict) conflicts.push(conflict);
    }
  }
  return conflicts.sort(
    (a, b) => a.memberId.localeCompare(b.memberId) || a.overlapStartsAt.localeCompare(b.overlapStartsAt)
  );
}

export function checkCrewAssignment(
  candidate: CrewAssignment,
  existing: CrewAssignment[]
): { valid: boolean; available: boolean; errors: OperationsIssue[]; conflicts: CrewConflict[] } {
  const errors = validateCrewAssignment(candidate);
  const conflicts =
    errors.length > 0
      ? []
      : existing
          .filter((a) => a.id !== candidate.id) // rescheduling itself is not a conflict
          .map((a) => overlaps(candidate, a))
          .filter((c): c is CrewConflict => c !== null);
  return { valid: errors.length === 0, available: errors.length === 0 && conflicts.length === 0, errors, conflicts };
}

export function isCrewMemberAvailable(
  memberId: string,
  startsAt: string,
  endsAt: string,
  assignments: CrewAssignment[],
  excludeAssignmentId?: string
): boolean {
  const candidate: CrewAssignment = { id: excludeAssignmentId ?? '__candidate__', memberId, jobId: '__check__', startsAt, endsAt };
  return checkCrewAssignment(candidate, assignments).available;
}

// ---------------------------------------------------------------------------
// 4. Inventory availability / reservation / costing
// ---------------------------------------------------------------------------

export interface InventoryItem {
  id: string;
  sku?: string;
  name?: string;
  onHand: number;
  reserved?: number;
  unitCostAud: number;
  reorderPoint?: number | null;
}

export interface InventoryAvailability {
  itemId: string;
  onHand: number;
  reserved: number;
  available: number;
  overReservedBy: number;
  isLowStock: boolean;
  onHandValueAud: number;
  reservedValueAud: number;
  availableValueAud: number;
  errors: OperationsIssue[];
}

export function inventoryAvailability(item: InventoryItem): InventoryAvailability {
  const errors: OperationsIssue[] = [];
  if (!isValidNonNegative(item?.onHand)) errors.push(issue('INVALID_ON_HAND', 'On-hand quantity must be a non-negative number.', 'onHand'));
  if (item?.reserved !== undefined && !isValidNonNegative(item.reserved)) {
    errors.push(issue('INVALID_RESERVED', 'Reserved quantity must be a non-negative number.', 'reserved'));
  }
  if (!isValidNonNegative(item?.unitCostAud)) errors.push(issue('INVALID_UNIT_COST', 'Unit cost must be a non-negative number.', 'unitCostAud'));
  const onHand = nonNegative(item?.onHand);
  const reserved = nonNegative(item?.reserved);
  const unitCost = nonNegative(item?.unitCostAud);
  const available = Math.max(0, onHand - reserved);
  return {
    itemId: item?.id ?? '',
    onHand,
    reserved,
    available,
    overReservedBy: Math.max(0, reserved - onHand),
    isLowStock: typeof item?.reorderPoint === 'number' && Number.isFinite(item.reorderPoint) && available <= item.reorderPoint,
    onHandValueAud: money(onHand * unitCost),
    reservedValueAud: money(Math.min(reserved, onHand) * unitCost),
    availableValueAud: money(available * unitCost),
    errors,
  };
}

export interface ReservationEvaluation {
  ok: boolean;
  requested: number;
  available: number;
  shortfall: number;
  resultingReserved: number;
  resultingAvailable: number;
  errors: OperationsIssue[];
}

export function evaluateReservation(item: InventoryItem, quantity: number): ReservationEvaluation {
  const availability = inventoryAvailability(item);
  const errors = [...availability.errors];
  if (!Number.isFinite(quantity) || quantity <= 0) {
    errors.push(issue('INVALID_QUANTITY', 'Reservation quantity must be greater than zero.', 'quantity'));
  }
  const requested = nonNegative(quantity);
  const shortfall = Math.max(0, requested - availability.available);
  const ok = errors.length === 0 && shortfall === 0;
  return {
    ok,
    requested,
    available: availability.available,
    shortfall,
    resultingReserved: ok ? availability.reserved + requested : availability.reserved,
    resultingAvailable: ok ? availability.available - requested : availability.available,
    errors,
  };
}

/** Pure reservation: returns a new item, never mutates the input. */
export function applyReservation(
  item: InventoryItem,
  quantity: number
): { ok: boolean; item: InventoryItem | null; evaluation: ReservationEvaluation } {
  const evaluation = evaluateReservation(item, quantity);
  if (!evaluation.ok) return { ok: false, item: null, evaluation };
  return { ok: true, item: { ...item, reserved: evaluation.resultingReserved }, evaluation };
}

export function releaseReservation(
  item: InventoryItem,
  quantity: number
): { ok: boolean; item: InventoryItem | null; errors: OperationsIssue[] } {
  const errors: OperationsIssue[] = [];
  if (!Number.isFinite(quantity) || quantity <= 0) {
    errors.push(issue('INVALID_QUANTITY', 'Release quantity must be greater than zero.', 'quantity'));
  }
  const reserved = nonNegative(item?.reserved);
  if (errors.length === 0 && quantity > reserved) {
    errors.push(issue('RELEASE_EXCEEDS_RESERVED', 'Cannot release more than is reserved.', 'quantity'));
  }
  if (errors.length > 0) return { ok: false, item: null, errors };
  return { ok: true, item: { ...item, reserved: reserved - quantity }, errors };
}

/** Consume reserved stock at install: on-hand and reserved both fall. */
export function consumeReservedStock(
  item: InventoryItem,
  quantity: number
): { ok: boolean; item: InventoryItem | null; errors: OperationsIssue[] } {
  const errors: OperationsIssue[] = [];
  if (!Number.isFinite(quantity) || quantity <= 0) {
    errors.push(issue('INVALID_QUANTITY', 'Consume quantity must be greater than zero.', 'quantity'));
  }
  const onHand = nonNegative(item?.onHand);
  const reserved = nonNegative(item?.reserved);
  if (errors.length === 0 && quantity > reserved) {
    errors.push(issue('CONSUME_EXCEEDS_RESERVED', 'Cannot consume more than is reserved.', 'quantity'));
  }
  if (errors.length === 0 && quantity > onHand) {
    errors.push(issue('CONSUME_EXCEEDS_ON_HAND', 'Cannot consume more than is on hand.', 'quantity'));
  }
  if (errors.length > 0) return { ok: false, item: null, errors };
  return { ok: true, item: { ...item, onHand: onHand - quantity, reserved: reserved - quantity }, errors };
}

export function inventoryValuation(items: InventoryItem[]): {
  itemCount: number;
  onHandValueAud: number;
  reservedValueAud: number;
  availableValueAud: number;
  lowStockItemIds: string[];
  overReservedItemIds: string[];
} {
  let onHandValue = 0;
  let reservedValue = 0;
  let availableValue = 0;
  const lowStockItemIds: string[] = [];
  const overReservedItemIds: string[] = [];
  for (const item of items) {
    const a = inventoryAvailability(item);
    onHandValue += a.onHandValueAud;
    reservedValue += a.reservedValueAud;
    availableValue += a.availableValueAud;
    if (a.isLowStock) lowStockItemIds.push(a.itemId);
    if (a.overReservedBy > 0) overReservedItemIds.push(a.itemId);
  }
  return {
    itemCount: items.length,
    onHandValueAud: money(onHandValue),
    reservedValueAud: money(reservedValue),
    availableValueAud: money(availableValue),
    lowStockItemIds,
    overReservedItemIds,
  };
}

export interface MaterialCostLine {
  itemId?: string;
  description?: string;
  quantity: number;
  unitCostAud: number;
}

export function materialCost(lines: MaterialCostLine[]): {
  lines: Array<MaterialCostLine & { lineCostAud: number }>;
  totalAud: number;
  errors: OperationsIssue[];
} {
  const errors: OperationsIssue[] = [];
  const priced = lines.map((line, index) => {
    if (!isValidNonNegative(line?.quantity)) {
      errors.push(issue('INVALID_QUANTITY', `Line ${index + 1} quantity must be a non-negative number.`, 'quantity'));
    }
    if (!isValidNonNegative(line?.unitCostAud)) {
      errors.push(issue('INVALID_UNIT_COST', `Line ${index + 1} unit cost must be a non-negative number.`, 'unitCostAud'));
    }
    return { ...line, lineCostAud: money(nonNegative(line?.quantity) * nonNegative(line?.unitCostAud)) };
  });
  return { lines: priced, totalAud: money(priced.reduce((sum, l) => sum + l.lineCostAud, 0)), errors };
}

// ---------------------------------------------------------------------------
// 5. DNSP / STC / state-scheme deadline queues
// ---------------------------------------------------------------------------

export type OperationsDeadlineKind = 'DNSP' | 'STC' | 'SCHEME';
export type DeadlineState = 'OVERDUE' | 'DUE_SOON' | 'ON_TRACK' | 'NO_DEADLINE';

export interface DeadlineQueueInput {
  id: string;
  jobId: string;
  kind: OperationsDeadlineKind;
  status: string;
  label?: string;
  dueAt?: string | null;
  submittedAt?: string | null;
  createdAt?: string | null;
}

export interface DeadlineQueueEntry extends DeadlineQueueInput {
  state: DeadlineState;
  effectiveDueAt: string | null;
  dueSource: 'EXPLICIT' | 'SLA' | 'NONE';
  daysUntilDue: number | null;
  ageDays: number | null;
}

export interface DeadlineQueueOptions {
  dueSoonDays?: number;
  /**
   * Operational follow-up SLA in calendar days from submission, per kind.
   * Only used when a record has no explicit due date; without it such
   * records queue as NO_DEADLINE instead of inventing a deadline.
   */
  slaDaysByKind?: Partial<Record<OperationsDeadlineKind, number>>;
  includeTerminal?: boolean;
}

const TERMINAL_STATUSES: Record<OperationsDeadlineKind, string[]> = {
  // REJECTED still needs action, so it stays in the queue.
  DNSP: ['APPROVED', 'NOT_REQUIRED'],
  // FAILED still needs action, so it stays in the queue.
  STC: ['APPROVED'],
  SCHEME: ['APPROVED', 'PAID', 'COMPLETED', 'CLOSED', 'NOT_ELIGIBLE'],
};

export function isTerminalDeadlineStatus(kind: OperationsDeadlineKind, status: string): boolean {
  return TERMINAL_STATUSES[kind].includes((status ?? '').trim().toUpperCase());
}

export function buildDeadlineQueue(
  items: DeadlineQueueInput[],
  now: Date | string = new Date(),
  options: DeadlineQueueOptions = {}
): DeadlineQueueEntry[] {
  const at = nowMs(now);
  const dueSoonDays = options.dueSoonDays ?? 3;
  const entries: DeadlineQueueEntry[] = [];
  for (const item of items) {
    if (!options.includeTerminal && isTerminalDeadlineStatus(item.kind, item.status)) continue;
    let effectiveDueAt: string | null = null;
    let dueSource: DeadlineQueueEntry['dueSource'] = 'NONE';
    if (item.dueAt && parseMs(item.dueAt) !== null) {
      effectiveDueAt = item.dueAt;
      dueSource = 'EXPLICIT';
    } else {
      const slaDays = options.slaDaysByKind?.[item.kind];
      const submittedMs = parseMs(item.submittedAt ?? item.createdAt);
      if (typeof slaDays === 'number' && Number.isFinite(slaDays) && slaDays > 0 && submittedMs !== null) {
        const slaDue = new Date(submittedMs + slaDays * DAY_MS);
        // Keep date-only submissions as calendar dates so due-today
        // is not overdue (see header conventions).
        effectiveDueAt = isDateOnly(item.submittedAt ?? item.createdAt)
          ? slaDue.toISOString().slice(0, 10)
          : slaDue.toISOString();
        dueSource = 'SLA';
      }
    }
    const days = effectiveDueAt ? daysUntilDue(effectiveDueAt, at) : null;
    const state: DeadlineState =
      effectiveDueAt === null || days === null
        ? 'NO_DEADLINE'
        : isPastDue(effectiveDueAt, at)
          ? 'OVERDUE'
          : days <= dueSoonDays
            ? 'DUE_SOON'
            : 'ON_TRACK';
    entries.push({
      ...item,
      state,
      effectiveDueAt,
      dueSource,
      daysUntilDue: days,
      ageDays: ageInDays(item.submittedAt ?? item.createdAt, at),
    });
  }
  const stateRank: Record<DeadlineState, number> = { OVERDUE: 0, DUE_SOON: 1, ON_TRACK: 2, NO_DEADLINE: 3 };
  return entries.sort((a, b) => {
    if (stateRank[a.state] !== stateRank[b.state]) return stateRank[a.state] - stateRank[b.state];
    const da = a.daysUntilDue ?? Number.POSITIVE_INFINITY;
    const db = b.daysUntilDue ?? Number.POSITIVE_INFINITY;
    if (da !== db) return da - db;
    return (b.ageDays ?? 0) - (a.ageDays ?? 0);
  });
}

export interface DnspDeadlineRow {
  id: string;
  job_id: string;
  status: DnspStatus;
  submitted_at: string | null;
  created_at?: string;
  due_at?: string | null;
  dnsps_name?: string;
}

export interface StcDeadlineRow {
  id: string;
  job_id: string;
  claim_status: StcClaimStatus;
  submitted_at: string | null;
  created_at?: string;
  due_at?: string | null;
}

export interface SchemeDeadlineRow {
  id: string;
  job_id: string;
  status: string;
  scheme_name?: string;
  submitted_at?: string | null;
  created_at?: string;
  due_at?: string | null;
}

export function dnspDeadlineQueue(rows: DnspDeadlineRow[], now?: Date | string, options?: DeadlineQueueOptions): DeadlineQueueEntry[] {
  return buildDeadlineQueue(
    rows.map((r) => ({
      id: r.id, jobId: r.job_id, kind: 'DNSP' as const, status: r.status,
      label: r.dnsps_name, dueAt: r.due_at ?? null, submittedAt: r.submitted_at, createdAt: r.created_at ?? null,
    })),
    now,
    options
  );
}

export function stcDeadlineQueue(rows: StcDeadlineRow[], now?: Date | string, options?: DeadlineQueueOptions): DeadlineQueueEntry[] {
  return buildDeadlineQueue(
    rows.map((r) => ({
      id: r.id, jobId: r.job_id, kind: 'STC' as const, status: r.claim_status,
      dueAt: r.due_at ?? null, submittedAt: r.submitted_at, createdAt: r.created_at ?? null,
    })),
    now,
    options
  );
}

export function schemeDeadlineQueue(rows: SchemeDeadlineRow[], now?: Date | string, options?: DeadlineQueueOptions): DeadlineQueueEntry[] {
  return buildDeadlineQueue(
    rows.map((r) => ({
      id: r.id, jobId: r.job_id, kind: 'SCHEME' as const, status: r.status,
      label: r.scheme_name, dueAt: r.due_at ?? null, submittedAt: r.submitted_at ?? null, createdAt: r.created_at ?? null,
    })),
    now,
    options
  );
}

/** One combined, urgency-sorted queue across DNSP, STC and scheme work. */
export function operationsDeadlineQueue(
  input: { dnsp?: DnspDeadlineRow[]; stc?: StcDeadlineRow[]; schemes?: SchemeDeadlineRow[] },
  now: Date | string = new Date(),
  options: DeadlineQueueOptions = {}
): DeadlineQueueEntry[] {
  const items: DeadlineQueueInput[] = [
    ...(input.dnsp ?? []).map((r) => ({
      id: r.id, jobId: r.job_id, kind: 'DNSP' as const, status: r.status as string,
      label: r.dnsps_name, dueAt: r.due_at ?? null, submittedAt: r.submitted_at, createdAt: r.created_at ?? null,
    })),
    ...(input.stc ?? []).map((r) => ({
      id: r.id, jobId: r.job_id, kind: 'STC' as const, status: r.claim_status as string,
      dueAt: r.due_at ?? null, submittedAt: r.submitted_at, createdAt: r.created_at ?? null,
    })),
    ...(input.schemes ?? []).map((r) => ({
      id: r.id, jobId: r.job_id, kind: 'SCHEME' as const, status: r.status,
      label: r.scheme_name, dueAt: r.due_at ?? null, submittedAt: r.submitted_at ?? null, createdAt: r.created_at ?? null,
    })),
  ];
  return buildDeadlineQueue(items, now, options);
}

// ---------------------------------------------------------------------------
// 6. Design checks (export / phase / string voltage / CEC)
// ---------------------------------------------------------------------------

export type DesignCheckStatus = 'PASS' | 'WARN' | 'FAIL';

export interface DesignCheck {
  key: string;
  status: DesignCheckStatus;
  detail: string;
  value?: number;
  limit?: number;
}

export interface DesignStringInput {
  id?: string;
  panelsInSeries: number;
  panelVoc: number;
  panelVmp?: number | null;
  /** Fractional temperature coefficient per °C, e.g. -0.0027 for -0.27%/°C. */
  vocTempCoeffPerC?: number | null;
  vmpTempCoeffPerC?: number | null;
  minCellTempC?: number | null;
  maxCellTempC?: number | null;
}

export interface DesignEquipmentInput {
  name: string;
  type?: string;
  cecApproved: boolean;
  cecListingRef?: string | null;
}

export interface DesignCheckInput {
  phaseType: PhaseType;
  systemKw: number;
  panelQty: number;
  panelKwEach: number;
  inverterKw: number;
  inverterQty: number;
  inverterPhaseType?: PhaseType | null;
  exportLimitKw: number;
  /** From the DNSP reference row for this phase; null when unknown. */
  standardExportLimitKw?: number | null;
  /** Optional per-phase export split (1 entry single-phase, 3 three-phase). */
  perPhaseExportKw?: number[] | null;
  strings?: DesignStringInput[];
  inverterMaxDcVoltage?: number | null;
  inverterMpptMinVoltage?: number | null;
  inverterMpptMaxVoltage?: number | null;
  equipment?: DesignEquipmentInput[];
}

export interface DesignCheckOptions {
  /** Operational warning levels, not regulatory limits. */
  dcAcWarnRatio?: number;
  dcAcLowWarnRatio?: number;
  arrayMismatchWarnPct?: number;
  arrayMismatchFailPct?: number;
  phaseImbalanceWarnPct?: number;
  stringVoltageMarginWarnPct?: number;
}

export interface DesignStringResult {
  id: string;
  coldVoc: number | null;
  operatingVoltage: number | null;
}

export function evaluateDesignChecks(
  input: DesignCheckInput,
  options: DesignCheckOptions = {}
): {
  ok: boolean;
  checks: DesignCheck[];
  computed: { arrayKw: number; inverterKwTotal: number; dcAcRatio: number | null; strings: DesignStringResult[] };
} {
  const checks: DesignCheck[] = [];
  const push = (key: string, status: DesignCheckStatus, detail: string, value?: number, limit?: number) =>
    checks.push({ key, status, detail, ...(value !== undefined ? { value } : {}), ...(limit !== undefined ? { limit } : {}) });

  const inputsValid =
    isValidNonNegative(input.systemKw) && input.systemKw > 0 &&
    Number.isInteger(input.panelQty) && input.panelQty > 0 &&
    isValidNonNegative(input.panelKwEach) && input.panelKwEach > 0 &&
    isValidNonNegative(input.inverterKw) && input.inverterKw > 0 &&
    Number.isInteger(input.inverterQty) && input.inverterQty > 0 &&
    Number.isFinite(input.exportLimitKw);
  if (!inputsValid) {
    push('inputs', 'FAIL', 'System, panel, inverter and export figures must be positive numbers (quantities whole).');
  }

  const arrayKw = roundTo(nonNegative(input.panelQty) * nonNegative(input.panelKwEach), 3);
  const inverterKwTotal = roundTo(nonNegative(input.inverterKw) * nonNegative(input.inverterQty), 3);
  const dcAcRatio = inverterKwTotal > 0 ? roundTo(arrayKw / inverterKwTotal, 3) : null;

  if (inputsValid) {
    const mismatchPct = (Math.abs(arrayKw - input.systemKw) / input.systemKw) * 100;
    const warnPct = options.arrayMismatchWarnPct ?? 2;
    const failPct = options.arrayMismatchFailPct ?? 10;
    push(
      'array_size',
      mismatchPct > failPct ? 'FAIL' : mismatchPct > warnPct ? 'WARN' : 'PASS',
      `Panel array is ${arrayKw} kW vs stated system ${input.systemKw} kW (${round2(mismatchPct)}% difference).`,
      arrayKw,
      input.systemKw
    );
    const warnRatio = options.dcAcWarnRatio ?? 1.33;
    const lowRatio = options.dcAcLowWarnRatio ?? 0.8;
    push(
      'dc_ac_ratio',
      dcAcRatio !== null && (dcAcRatio > warnRatio || dcAcRatio < lowRatio) ? 'WARN' : 'PASS',
      `DC/AC ratio is ${dcAcRatio ?? 'unknown'} (array ${arrayKw} kW, inverter ${inverterKwTotal} kW).`,
      dcAcRatio ?? undefined,
      warnRatio
    );
  }

  // Export limit vs inverter capacity and the DNSP standard limit.
  if (!Number.isFinite(input.exportLimitKw) || input.exportLimitKw < 0) {
    push('export_limit', 'FAIL', 'Export limit must be zero or greater.', input.exportLimitKw);
  } else if (inverterKwTotal > 0 && input.exportLimitKw > inverterKwTotal) {
    push('export_limit', 'FAIL', `Export limit ${input.exportLimitKw} kW exceeds inverter capacity ${inverterKwTotal} kW.`, input.exportLimitKw, inverterKwTotal);
  } else if (input.standardExportLimitKw === null || input.standardExportLimitKw === undefined) {
    push('export_limit', 'WARN', 'No DNSP standard export limit supplied, so export cannot be checked against it.', input.exportLimitKw);
  } else if (input.exportLimitKw > input.standardExportLimitKw) {
    push('export_limit', 'WARN', `Export limit ${input.exportLimitKw} kW is above the standard ${input.standardExportLimitKw} kW and will need DNSP assessment.`, input.exportLimitKw, input.standardExportLimitKw);
  } else {
    push('export_limit', 'PASS', `Export limit ${input.exportLimitKw} kW is within the standard ${input.standardExportLimitKw} kW.`, input.exportLimitKw, input.standardExportLimitKw);
  }

  // Phase agreement and per-phase balance.
  if (input.inverterPhaseType) {
    push(
      'phase_match',
      input.inverterPhaseType === input.phaseType ? 'PASS' : 'FAIL',
      input.inverterPhaseType === input.phaseType
        ? `Inverter phase matches the ${input.phaseType === 'THREE' ? 'three' : 'single'}-phase supply.`
        : `Inverter is ${input.inverterPhaseType} phase but the supply is ${input.phaseType} phase.`
    );
  } else {
    push('phase_match', 'WARN', 'Inverter phase type not supplied, so phase agreement cannot be checked.');
  }
  if (input.perPhaseExportKw && input.perPhaseExportKw.length > 0) {
    const expectedPhases = input.phaseType === 'THREE' ? 3 : 1;
    if (input.perPhaseExportKw.length !== expectedPhases || input.perPhaseExportKw.some((v) => !isValidNonNegative(v))) {
      push('phase_balance', 'FAIL', `Per-phase export must list ${expectedPhases} non-negative value(s).`);
    } else if (expectedPhases === 3) {
      const total = input.perPhaseExportKw.reduce((s, v) => s + v, 0);
      const avg = total / 3;
      const imbalancePct = avg > 0 ? ((Math.max(...input.perPhaseExportKw) - Math.min(...input.perPhaseExportKw)) / avg) * 100 : 0;
      const warnPct = options.phaseImbalanceWarnPct ?? 20;
      push(
        'phase_balance',
        imbalancePct > warnPct ? 'WARN' : 'PASS',
        `Per-phase export imbalance is ${round2(imbalancePct)}% (total ${round2(total)} kW).`,
        round2(imbalancePct),
        warnPct
      );
    } else {
      push('phase_balance', 'PASS', 'Single-phase export needs no phase balancing.');
    }
  }

  // String voltages: cold Voc against the inverter maximum, hot Vmp
  // against the MPPT window. Temperature correction only when the caller
  // supplies both a coefficient and a cell temperature.
  const stringResults: DesignStringResult[] = [];
  const strings = input.strings ?? [];
  if (strings.length === 0) {
    push('strings', 'WARN', 'No string configuration supplied, so string voltages cannot be checked.');
  }
  strings.forEach((s, index) => {
    const id = s.id ?? `string-${index + 1}`;
    const validString =
      Number.isInteger(s.panelsInSeries) && s.panelsInSeries > 0 && isValidNonNegative(s.panelVoc) && s.panelVoc > 0;
    if (!validString) {
      push(`string:${id}:voc`, 'FAIL', `String ${id} needs a whole panel count and a positive panel Voc.`);
      stringResults.push({ id, coldVoc: null, operatingVoltage: null });
      return;
    }
    const coldFactor =
      typeof s.vocTempCoeffPerC === 'number' && typeof s.minCellTempC === 'number'
        ? 1 + s.vocTempCoeffPerC * (s.minCellTempC - 25)
        : 1;
    const coldVoc = roundTo(s.panelsInSeries * s.panelVoc * coldFactor, 1);
    const vmpCoeff = s.vmpTempCoeffPerC ?? s.vocTempCoeffPerC;
    const hotFactor =
      typeof vmpCoeff === 'number' && typeof s.maxCellTempC === 'number' ? 1 + vmpCoeff * (s.maxCellTempC - 25) : 1;
    const operatingVoltage =
      typeof s.panelVmp === 'number' && s.panelVmp > 0 ? roundTo(s.panelsInSeries * s.panelVmp * hotFactor, 1) : null;
    stringResults.push({ id, coldVoc, operatingVoltage });

    const maxDc = input.inverterMaxDcVoltage;
    if (typeof maxDc !== 'number' || !(maxDc > 0)) {
      push(`string:${id}:voc`, 'WARN', `String ${id} cold Voc is ${coldVoc} V but no inverter maximum DC voltage was supplied.`, coldVoc);
    } else if (coldVoc > maxDc) {
      push(`string:${id}:voc`, 'FAIL', `String ${id} cold Voc ${coldVoc} V exceeds inverter maximum ${maxDc} V.`, coldVoc, maxDc);
    } else {
      const marginPct = ((maxDc - coldVoc) / maxDc) * 100;
      const warnPct = options.stringVoltageMarginWarnPct ?? 5;
      push(
        `string:${id}:voc`,
        marginPct < warnPct ? 'WARN' : 'PASS',
        `String ${id} cold Voc ${coldVoc} V is within inverter maximum ${maxDc} V (${round2(marginPct)}% margin).`,
        coldVoc,
        maxDc
      );
    }

    const mpptMin = input.inverterMpptMinVoltage;
    const mpptMax = input.inverterMpptMaxVoltage;
    if (operatingVoltage === null) {
      push(`string:${id}:mppt`, 'WARN', `String ${id} has no panel Vmp, so the MPPT window cannot be checked.`);
    } else if (typeof mpptMin !== 'number' || typeof mpptMax !== 'number') {
      push(`string:${id}:mppt`, 'WARN', `String ${id} operating voltage is ${operatingVoltage} V but no MPPT window was supplied.`, operatingVoltage);
    } else if (operatingVoltage < mpptMin || operatingVoltage > mpptMax) {
      push(`string:${id}:mppt`, 'FAIL', `String ${id} operating voltage ${operatingVoltage} V is outside the MPPT window ${mpptMin}-${mpptMax} V.`, operatingVoltage, operatingVoltage < mpptMin ? mpptMin : mpptMax);
    } else {
      push(`string:${id}:mppt`, 'PASS', `String ${id} operating voltage ${operatingVoltage} V is inside the MPPT window ${mpptMin}-${mpptMax} V.`, operatingVoltage);
    }
  });

  // CEC listing flags (as recorded in the equipment library).
  const equipment = input.equipment ?? [];
  if (equipment.length === 0) {
    push('cec', 'WARN', 'No equipment supplied, so CEC listing cannot be checked.');
  }
  for (const item of equipment) {
    if (!item.cecApproved) {
      push(`cec:${item.name}`, 'FAIL', `${item.name} is not flagged CEC approved.`);
    } else if (!item.cecListingRef?.trim()) {
      push(`cec:${item.name}`, 'WARN', `${item.name} is flagged CEC approved but has no listing reference recorded.`);
    } else {
      push(`cec:${item.name}`, 'PASS', `${item.name} is CEC approved (${item.cecListingRef.trim()}).`);
    }
  }

  return {
    ok: checks.every((c) => c.status !== 'FAIL'),
    checks,
    computed: { arrayKw, inverterKwTotal, dcAcRatio, strings: stringResults },
  };
}

// ---------------------------------------------------------------------------
// 7. Service / warranty
// ---------------------------------------------------------------------------

export interface ServiceWorkItem {
  id: string;
  jobId?: string;
  serviceType: ServiceType;
  status: ServiceStatus;
  dueDate: string;
  assignedToId?: string | null;
  completedAt?: string | null;
  warrantyExpiresAt?: string | null;
  coveredByWarranty?: boolean;
  labourCostAud?: number;
  partsCostAud?: number;
  travelCostAud?: number;
  customerChargeAud?: number;
}

export type ServiceDueState = 'OVERDUE' | 'DUE_SOON' | 'SCHEDULED' | 'DONE' | 'INVALID_DATE';

export function classifyServiceDue(
  record: ServiceWorkItem,
  now: Date | string = new Date(),
  options: { dueSoonDays?: number } = {}
): { record: ServiceWorkItem; state: ServiceDueState; daysUntilDue: number | null; isOverdue: boolean } {
  const at = nowMs(now);
  const days = daysUntilDue(record.dueDate, at);
  if (record.status === 'DONE') return { record, state: 'DONE', daysUntilDue: days, isOverdue: false };
  if (days === null) return { record, state: 'INVALID_DATE', daysUntilDue: null, isOverdue: false };
  const overdue = isPastDue(record.dueDate, at);
  const dueSoon = !overdue && days <= (options.dueSoonDays ?? 30);
  return {
    record,
    state: overdue ? 'OVERDUE' : dueSoon ? 'DUE_SOON' : 'SCHEDULED',
    daysUntilDue: days,
    isOverdue: overdue,
  };
}

/** Open service work, most overdue / soonest due first. */
export function serviceQueue(records: ServiceWorkItem[], now: Date | string = new Date(), options: { dueSoonDays?: number } = {}) {
  return records
    .filter((r) => r.status === 'OPEN')
    .map((r) => classifyServiceDue(r, now, options))
    .sort((a, b) => (a.daysUntilDue ?? Number.POSITIVE_INFINITY) - (b.daysUntilDue ?? Number.POSITIVE_INFINITY));
}

/** Warranty expiry date (YYYY-MM-DD), clamping 29 Feb to 28 Feb. */
export function computeWarrantyExpiryDate(startDate: string, warrantyYears: number): string | null {
  const startMs = parseMs(startDate);
  if (startMs === null || !Number.isFinite(warrantyYears) || warrantyYears < 0) return null;
  const start = new Date(startMs);
  const wholeYears = Math.floor(warrantyYears);
  const extraDays = Math.round((warrantyYears - wholeYears) * 365);
  const targetYear = start.getUTCFullYear() + wholeYears;
  const month = start.getUTCMonth();
  const lastDayOfMonth = new Date(Date.UTC(targetYear, month + 1, 0)).getUTCDate();
  const day = Math.min(start.getUTCDate(), lastDayOfMonth);
  const expiry = new Date(Date.UTC(targetYear, month, day) + extraDays * DAY_MS);
  return expiry.toISOString().slice(0, 10);
}

export type WarrantyState = 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED' | 'UNKNOWN';

export function warrantyStatus(
  warrantyExpiresAt: string | null | undefined,
  now: Date | string = new Date(),
  options: { expiringSoonDays?: number } = {}
): { state: WarrantyState; daysRemaining: number | null } {
  if (!warrantyExpiresAt || parseMs(warrantyExpiresAt) === null) return { state: 'UNKNOWN', daysRemaining: null };
  const at = nowMs(now);
  const days = daysUntilDue(warrantyExpiresAt, at);
  if (days === null) return { state: 'UNKNOWN', daysRemaining: null };
  if (isPastDue(warrantyExpiresAt, at)) return { state: 'EXPIRED', daysRemaining: days };
  if (days <= (options.expiringSoonDays ?? 90)) return { state: 'EXPIRING_SOON', daysRemaining: days };
  return { state: 'ACTIVE', daysRemaining: days };
}

export interface ServiceTechnicianCandidate {
  id: string;
  role: UserRole;
  isActive: boolean;
  accreditationExpiresAt?: string | null;
}

const SERVICE_ELIGIBLE_ROLES: UserRole[] = ['OWNER', 'ADMIN', 'OFFICE', 'INSTALLER'];

export function canAssignServiceTechnician(
  candidate: ServiceTechnicianCandidate,
  now: Date | string = new Date()
): { ok: boolean; reasons: OperationsIssue[] } {
  const reasons: OperationsIssue[] = [];
  if (!candidate?.isActive) reasons.push(issue('INACTIVE', 'Inactive members cannot be assigned service work.'));
  if (!SERVICE_ELIGIBLE_ROLES.includes(candidate?.role)) {
    reasons.push(issue('ROLE_NOT_ELIGIBLE', `Role ${candidate?.role ?? 'unknown'} cannot be assigned service work.`));
  }
  if (candidate?.accreditationExpiresAt && isPastDue(candidate.accreditationExpiresAt, nowMs(now))) {
    reasons.push(issue('ACCREDITATION_EXPIRED', 'Accreditation has expired.'));
  }
  return { ok: reasons.length === 0, reasons };
}

function serviceRecordCost(record: ServiceWorkItem): number {
  return money(nonNegative(record.labourCostAud) + nonNegative(record.partsCostAud) + nonNegative(record.travelCostAud));
}

export function serviceCostSummary(records: ServiceWorkItem[]): {
  recordCount: number;
  openCount: number;
  completedCount: number;
  totalCostAud: number;
  completedCostAud: number;
  openEstimatedCostAud: number;
  warrantyCoveredCostAud: number;
  chargeableCostAud: number;
  customerChargesAud: number;
  averageCompletedCostAud: number | null;
  byType: Record<string, { count: number; costAud: number }>;
} {
  let total = 0;
  let completed = 0;
  let open = 0;
  let warranty = 0;
  let chargeable = 0;
  let customerCharges = 0;
  let completedCount = 0;
  const byType: Record<string, { count: number; costAud: number }> = {};
  for (const record of records) {
    const cost = serviceRecordCost(record);
    total += cost;
    if (record.status === 'DONE') {
      completed += cost;
      completedCount += 1;
    } else {
      open += cost;
    }
    if (record.coveredByWarranty) warranty += cost;
    else chargeable += cost;
    customerCharges += nonNegative(record.customerChargeAud);
    const bucket = byType[record.serviceType] ?? { count: 0, costAud: 0 };
    bucket.count += 1;
    bucket.costAud = money(bucket.costAud + cost);
    byType[record.serviceType] = bucket;
  }
  return {
    recordCount: records.length,
    openCount: records.length - completedCount,
    completedCount,
    totalCostAud: money(total),
    completedCostAud: money(completed),
    openEstimatedCostAud: money(open),
    warrantyCoveredCostAud: money(warranty),
    chargeableCostAud: money(chargeable),
    customerChargesAud: money(customerCharges),
    averageCompletedCostAud: completedCount > 0 ? money(completed / completedCount) : null,
    byType,
  };
}

// ---------------------------------------------------------------------------
// 8. Reporting aggregates (pipeline / receivables / STC ageing / margin)
// ---------------------------------------------------------------------------

export interface PipelineJobInput {
  status: JobStatus | string;
  estimatedValueAud?: number | null;
  archivedAt?: string | null;
  archived_at?: string | null;
}

export function pipelineReport(
  jobs: PipelineJobInput[],
  options: { includeArchived?: boolean } = {}
): {
  totalJobs: number;
  totalValueAud: number;
  openJobs: number;
  openValueAud: number;
  contractedJobs: number;
  contractedValueAud: number;
  paidJobs: number;
  paidValueAud: number;
  cancelledJobs: number;
  /** Snapshot share of jobs at CONTRACT or beyond; not a cohort conversion rate. */
  snapshotContractRatePct: number | null;
  byStatus: Array<{ status: string; count: number; valueAud: number }>;
} {
  const rows = jobs.filter((j) => options.includeArchived || !(j.archivedAt ?? j.archived_at));
  const contractIndex = JOB_STAGE_ORDER.indexOf('CONTRACT');
  const buckets = new Map<string, { status: string; count: number; valueAud: number }>();
  for (const status of [...JOB_STAGE_ORDER, 'CANCELLED' as JobStatus]) {
    buckets.set(status, { status, count: 0, valueAud: 0 });
  }
  let totalValue = 0;
  let openJobs = 0;
  let openValue = 0;
  let contractedJobs = 0;
  let contractedValue = 0;
  let paidJobs = 0;
  let paidValue = 0;
  let cancelledJobs = 0;
  for (const job of rows) {
    const value = nonNegative(job.estimatedValueAud ?? undefined);
    totalValue += value;
    const bucket = buckets.get(job.status) ?? { status: job.status, count: 0, valueAud: 0 };
    bucket.count += 1;
    bucket.valueAud = money(bucket.valueAud + value);
    buckets.set(job.status, bucket);
    if (job.status === 'CANCELLED') cancelledJobs += 1;
    else if (job.status === 'PAID') {
      paidJobs += 1;
      paidValue += value;
    } else {
      openJobs += 1;
      openValue += value;
    }
    const stageIndex = JOB_STAGE_ORDER.indexOf(job.status as JobStatus);
    if (stageIndex >= contractIndex) {
      contractedJobs += 1;
      contractedValue += value;
    }
  }
  const denominator = rows.length - cancelledJobs;
  return {
    totalJobs: rows.length,
    totalValueAud: money(totalValue),
    openJobs,
    openValueAud: money(openValue),
    contractedJobs,
    contractedValueAud: money(contractedValue),
    paidJobs,
    paidValueAud: money(paidValue),
    cancelledJobs,
    snapshotContractRatePct: denominator > 0 ? round2((contractedJobs / denominator) * 100) : null,
    byStatus: [...buckets.values()],
  };
}

export interface ReceivableInvoiceInput {
  status: InvoiceStatus | string;
  total: number;
  due_date?: string | null;
  dueDate?: string | null;
}

export interface AgeingBucket {
  count: number;
  totalAud: number;
}

function emptyBucket(): AgeingBucket {
  return { count: 0, totalAud: 0 };
}

function addToBucket(bucket: AgeingBucket, amount: number): void {
  bucket.count += 1;
  bucket.totalAud = money(bucket.totalAud + amount);
}

export function receivablesReport(
  invoices: ReceivableInvoiceInput[],
  now: Date | string = new Date()
): {
  outstandingCount: number;
  outstandingAud: number;
  overdueCount: number;
  overdueAud: number;
  draftAud: number;
  paidAud: number;
  ageing: { current: AgeingBucket; days1To30: AgeingBucket; days31To60: AgeingBucket; days61To90: AgeingBucket; days90Plus: AgeingBucket };
} {
  const at = nowMs(now);
  const ageing = {
    current: emptyBucket(),
    days1To30: emptyBucket(),
    days31To60: emptyBucket(),
    days61To90: emptyBucket(),
    days90Plus: emptyBucket(),
  };
  let outstandingCount = 0;
  let outstanding = 0;
  let overdueCount = 0;
  let overdue = 0;
  let draft = 0;
  let paid = 0;
  for (const invoice of invoices) {
    const amount = nonNegative(invoice.total);
    if (invoice.status === 'DRAFT') {
      draft += amount;
      continue;
    }
    if (invoice.status === 'PAID') {
      paid += amount;
      continue;
    }
    if (invoice.status !== 'SENT' && invoice.status !== 'OVERDUE') continue;
    outstandingCount += 1;
    outstanding += amount;
    const due = invoice.dueDate ?? invoice.due_date ?? null;
    const daysUntil = due ? daysUntilDue(due, at) : null;
    const daysPastDue = daysUntil === null ? null : -daysUntil;
    const isOverdue = invoice.status === 'OVERDUE' || (due !== null && isPastDue(due, at));
    if (isOverdue) {
      overdueCount += 1;
      overdue += amount;
    }
    // No due date (or not yet due) ages as current unless flagged OVERDUE
    // with no date to age from, which lands in the first overdue bucket.
    const age = daysPastDue ?? (invoice.status === 'OVERDUE' ? 1 : 0);
    if (age <= 0) addToBucket(ageing.current, amount);
    else if (age <= 30) addToBucket(ageing.days1To30, amount);
    else if (age <= 60) addToBucket(ageing.days31To60, amount);
    else if (age <= 90) addToBucket(ageing.days61To90, amount);
    else addToBucket(ageing.days90Plus, amount);
  }
  return {
    outstandingCount,
    outstandingAud: money(outstanding),
    overdueCount,
    overdueAud: money(overdue),
    draftAud: money(draft),
    paidAud: money(paid),
    ageing,
  };
}

export interface StcAgeingClaimInput {
  claim_status: StcClaimStatus | string;
  stc_count?: number;
  stc_value?: number;
  submitted_at?: string | null;
  created_at?: string | null;
}

export function stcAgeingReport(
  claims: StcAgeingClaimInput[],
  now: Date | string = new Date()
): {
  totalClaims: number;
  totalStcs: number;
  totalValueAud: number;
  pendingClaims: number;
  pendingStcs: number;
  pendingValueAud: number;
  approvedValueAud: number;
  byStatus: Record<string, { count: number; stcCount: number; valueAud: number }>;
  /** Ageing of non-approved claims from submission (or creation). */
  ageing: { days0To30: AgeingBucket; days31To60: AgeingBucket; days61To90: AgeingBucket; days90Plus: AgeingBucket; unknownAge: AgeingBucket };
} {
  const at = nowMs(now);
  const ageing = {
    days0To30: emptyBucket(),
    days31To60: emptyBucket(),
    days61To90: emptyBucket(),
    days90Plus: emptyBucket(),
    unknownAge: emptyBucket(),
  };
  const byStatus: Record<string, { count: number; stcCount: number; valueAud: number }> = {};
  let totalStcs = 0;
  let totalValue = 0;
  let pendingClaims = 0;
  let pendingStcs = 0;
  let pendingValue = 0;
  let approvedValue = 0;
  for (const claim of claims) {
    const stcs = nonNegative(claim.stc_count);
    const value = nonNegative(claim.stc_value);
    totalStcs += stcs;
    totalValue += value;
    const bucket = byStatus[claim.claim_status] ?? { count: 0, stcCount: 0, valueAud: 0 };
    bucket.count += 1;
    bucket.stcCount += stcs;
    bucket.valueAud = money(bucket.valueAud + value);
    byStatus[claim.claim_status] = bucket;
    if (claim.claim_status === 'APPROVED') {
      approvedValue += value;
      continue;
    }
    pendingClaims += 1;
    pendingStcs += stcs;
    pendingValue += value;
    const age = ageInDays(claim.submitted_at ?? claim.created_at, at);
    if (age === null) addToBucket(ageing.unknownAge, value);
    else if (age <= 30) addToBucket(ageing.days0To30, value);
    else if (age <= 60) addToBucket(ageing.days31To60, value);
    else if (age <= 90) addToBucket(ageing.days61To90, value);
    else addToBucket(ageing.days90Plus, value);
  }
  return {
    totalClaims: claims.length,
    totalStcs,
    totalValueAud: money(totalValue),
    pendingClaims,
    pendingStcs,
    pendingValueAud: money(pendingValue),
    approvedValueAud: money(approvedValue),
    byStatus,
    ageing,
  };
}

export interface MarginRowInput {
  id?: string;
  label?: string;
  revenueAud: number;
  directCostAud: number;
}

export function jobMargin(revenueAud: number, directCostAud: number): {
  revenueAud: number;
  directCostAud: number;
  grossProfitAud: number;
  marginPct: number | null;
} {
  const revenue = Number.isFinite(revenueAud) ? revenueAud : 0;
  const cost = Number.isFinite(directCostAud) ? directCostAud : 0;
  const profit = money(revenue - cost);
  return {
    revenueAud: money(revenue),
    directCostAud: money(cost),
    grossProfitAud: profit,
    marginPct: revenue > 0 ? round2((profit / revenue) * 100) : null,
  };
}

export function marginReport(rows: MarginRowInput[]): {
  rowCount: number;
  revenueAud: number;
  directCostAud: number;
  grossProfitAud: number;
  marginPct: number | null;
  lossMakingCount: number;
  rows: Array<MarginRowInput & { grossProfitAud: number; marginPct: number | null }>;
} {
  const priced = rows.map((row) => ({ ...row, ...jobMargin(row.revenueAud, row.directCostAud) }));
  const totals = jobMargin(
    priced.reduce((s, r) => s + r.revenueAud, 0),
    priced.reduce((s, r) => s + r.directCostAud, 0)
  );
  return {
    rowCount: rows.length,
    revenueAud: totals.revenueAud,
    directCostAud: totals.directCostAud,
    grossProfitAud: totals.grossProfitAud,
    marginPct: totals.marginPct,
    lossMakingCount: priced.filter((r) => r.grossProfitAud < 0).length,
    rows: priced,
  };
}

// ---------------------------------------------------------------------------
// 9. Member role / deactivate / remove policy
// ---------------------------------------------------------------------------

export const MEMBER_ROLES: UserRole[] = ['OWNER', 'ADMIN', 'SALES', 'DESIGNER', 'INSTALLER', 'OFFICE', 'VIEWER'];

export const MEMBER_ROLE_RANK: Record<UserRole, number> = {
  OWNER: 6,
  ADMIN: 5,
  OFFICE: 4,
  SALES: 3,
  DESIGNER: 2,
  INSTALLER: 1,
  VIEWER: 0,
};

export interface MemberPolicySubject {
  id: string;
  companyId: string;
  role: UserRole;
  isActive: boolean;
}

export type MemberAction = 'CHANGE_ROLE' | 'DEACTIVATE' | 'REACTIVATE' | 'REMOVE';

export function isLastActiveOwner(member: MemberPolicySubject, members: MemberPolicySubject[]): boolean {
  if (member.role !== 'OWNER' || !member.isActive) return false;
  return members.filter((m) => m.companyId === member.companyId && m.role === 'OWNER' && m.isActive).length <= 1;
}

/**
 * Policy for member administration, aligned with the `users:manage`
 * permission (OWNER/ADMIN only in compliance.ts) plus lockout guards:
 * nobody deactivates/removes/re-roles themselves, admins cannot manage
 * owners or fellow admins nor grant ADMIN/OWNER, the last active owner
 * cannot be demoted/deactivated/removed, and removal requires the member
 * to be deactivated first (and to hold no open assignments).
 */
export function evaluateMemberAction(
  actor: MemberPolicySubject,
  target: MemberPolicySubject,
  action: MemberAction,
  members: MemberPolicySubject[],
  options: { newRole?: UserRole; openAssignmentCount?: number } = {}
): { allowed: boolean; reasons: OperationsIssue[]; warnings: OperationsIssue[] } {
  const reasons: OperationsIssue[] = [];
  const warnings: OperationsIssue[] = [];
  const openAssignments = nonNegative(options.openAssignmentCount);

  if (!actor || !target) {
    return { allowed: false, reasons: [issue('MISSING_MEMBER', 'Actor and target members are required.')], warnings };
  }
  if (actor.companyId !== target.companyId) {
    reasons.push(issue('CROSS_COMPANY', 'Members can only be managed within their own company.'));
  }
  if (!actor.isActive) reasons.push(issue('ACTOR_INACTIVE', 'Inactive members cannot manage other members.'));
  if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
    reasons.push(issue('ACTOR_NOT_MANAGER', 'Only owners and admins can manage members.'));
  }
  if (actor.id === target.id && action !== 'REACTIVATE') {
    reasons.push(issue('SELF_ACTION_NOT_ALLOWED', 'You cannot change your own role, deactivate or remove yourself.'));
  }
  if (actor.role === 'ADMIN' && actor.id !== target.id && (target.role === 'OWNER' || target.role === 'ADMIN')) {
    reasons.push(issue('ADMIN_CANNOT_MANAGE_PEER_OR_OWNER', 'Admins cannot manage owners or other admins.'));
  }

  if (action === 'CHANGE_ROLE') {
    if (!options.newRole || !MEMBER_ROLES.includes(options.newRole)) {
      reasons.push(issue('INVALID_ROLE', 'A valid new role is required.', 'newRole'));
    } else {
      if (options.newRole === target.role) reasons.push(issue('SAME_ROLE', 'Member already has that role.', 'newRole'));
      if (actor.role === 'ADMIN' && (options.newRole === 'OWNER' || options.newRole === 'ADMIN')) {
        reasons.push(issue('ADMIN_CANNOT_GRANT_ADMIN_OR_OWNER', 'Only an owner can grant admin or owner roles.', 'newRole'));
      }
      if (target.role === 'OWNER' && options.newRole !== 'OWNER' && isLastActiveOwner(target, members)) {
        reasons.push(issue('LAST_ACTIVE_OWNER', 'The last active owner cannot be demoted.'));
      }
    }
    if (!target.isActive) reasons.push(issue('TARGET_INACTIVE', 'Reactivate the member before changing their role.'));
  }

  if (action === 'DEACTIVATE') {
    if (!target.isActive) reasons.push(issue('ALREADY_INACTIVE', 'Member is already inactive.'));
    if (isLastActiveOwner(target, members)) {
      reasons.push(issue('LAST_ACTIVE_OWNER', 'The last active owner cannot be deactivated.'));
    }
    if (openAssignments > 0) {
      warnings.push(issue('OPEN_ASSIGNMENTS', `Member still holds ${openAssignments} open assignment(s); reassign them.`));
    }
  }

  if (action === 'REACTIVATE' && target.isActive) {
    reasons.push(issue('ALREADY_ACTIVE', 'Member is already active.'));
  }

  if (action === 'REMOVE') {
    if (target.isActive) {
      reasons.push(issue('DEACTIVATE_BEFORE_REMOVE', 'Deactivate the member before removing them.'));
    }
    if (isLastActiveOwner(target, members)) {
      reasons.push(issue('LAST_ACTIVE_OWNER', 'The last active owner cannot be removed.'));
    }
    if (openAssignments > 0) {
      reasons.push(issue('OPEN_ASSIGNMENTS_BLOCK_REMOVE', 'Reassign open work before removing this member.'));
    }
  }

  return { allowed: reasons.length === 0, reasons, warnings };
}

export function canChangeMemberRole(
  actor: MemberPolicySubject,
  target: MemberPolicySubject,
  newRole: UserRole,
  members: MemberPolicySubject[]
): boolean {
  return evaluateMemberAction(actor, target, 'CHANGE_ROLE', members, { newRole }).allowed;
}

export function canDeactivateMember(
  actor: MemberPolicySubject,
  target: MemberPolicySubject,
  members: MemberPolicySubject[],
  openAssignmentCount = 0
): boolean {
  return evaluateMemberAction(actor, target, 'DEACTIVATE', members, { openAssignmentCount }).allowed;
}

export function canRemoveMember(
  actor: MemberPolicySubject,
  target: MemberPolicySubject,
  members: MemberPolicySubject[],
  openAssignmentCount = 0
): boolean {
  return evaluateMemberAction(actor, target, 'REMOVE', members, { openAssignmentCount }).allowed;
}
