import { describe, expect, it } from 'vitest';
import {
  applyReservation,
  buildDeadlineQueue,
  canAssignServiceTechnician,
  canChangeMemberRole,
  canDeactivateMember,
  canRemoveMember,
  checkCrewAssignment,
  classifyLeadTask,
  classifyServiceDue,
  computeFollowUpDueAt,
  computeWarrantyExpiryDate,
  consumeReservedStock,
  detectCrewConflicts,
  evaluateDesignChecks,
  evaluateMemberAction,
  evaluateReservation,
  inventoryAvailability,
  inventoryValuation,
  isCrewMemberAvailable,
  isLastActiveOwner,
  isLeadTaskOverdue,
  jobMargin,
  leadTaskQueue,
  leadTaskSummary,
  marginReport,
  materialCost,
  operationsDeadlineQueue,
  pipelineReport,
  receivablesReport,
  releaseReservation,
  serviceCostSummary,
  serviceQueue,
  stcAgeingReport,
  validateCommunicationLog,
  warrantyStatus,
  type CrewAssignment,
  type LeadTask,
  type MemberPolicySubject,
} from '../src/shared/operations.ts';

const NOW = '2026-12-06T12:00:00Z';

describe('lead task follow-up due/overdue', () => {
  const tasks: LeadTask[] = [
    { id: 't-upcoming', status: 'OPEN', dueAt: '2026-12-20', priority: 'URGENT' },
    { id: 't-overdue', status: 'OPEN', dueAt: '2026-12-03', priority: 'LOW' },
    { id: 't-today', status: 'OPEN', dueAt: '2026-12-06' },
    { id: 't-done', status: 'DONE', dueAt: '2026-11-01', completedAt: '2026-11-02' },
    { id: 't-bad', status: 'OPEN', dueAt: 'not-a-date' },
  ];

  it('classifies overdue, due-today (not overdue) and done tasks', () => {
    expect(classifyLeadTask(tasks[1], NOW)).toMatchObject({ state: 'OVERDUE', daysUntilDue: -3, isOverdue: true });
    expect(classifyLeadTask(tasks[2], NOW)).toMatchObject({ state: 'DUE_SOON', daysUntilDue: 0, isOverdue: false });
    expect(classifyLeadTask(tasks[3], NOW)).toMatchObject({ state: 'DONE', isOverdue: false });
    expect(classifyLeadTask(tasks[4], NOW).state).toBe('INVALID_DATE');
    expect(isLeadTaskOverdue(tasks[1], NOW)).toBe(true);
    expect(isLeadTaskOverdue(tasks[0], NOW)).toBe(false);
  });

  it('queues open tasks most-overdue first and summarises', () => {
    expect(leadTaskQueue(tasks, NOW).map((c) => c.task.id)).toEqual(['t-overdue', 't-today', 't-upcoming', 't-bad']);
    expect(leadTaskSummary(tasks, NOW)).toEqual({
      open: 4, overdue: 1, dueSoon: 1, upcoming: 1, done: 1, cancelled: 0, invalidDate: 1,
    });
  });

  it('computes the next follow-up from last contact', () => {
    expect(computeFollowUpDueAt('2026-12-01T09:00:00Z', 3)).toBe('2026-12-04T09:00:00.000Z');
    expect(computeFollowUpDueAt('junk', 3)).toBeNull();
    expect(computeFollowUpDueAt('2026-12-01T09:00:00Z', 0)).toBeNull();
  });
});

describe('communication log validation', () => {
  it('accepts and normalises a valid email entry', () => {
    const result = validateCommunicationLog(
      {
        jobId: ' job-1 ',
        channel: 'EMAIL',
        direction: 'OUTBOUND',
        subject: ' Your quote ',
        body: ' Attached. ',
        contactEmail: 'Customer@Example.COM',
        occurredAt: '2026-12-06T10:00:00Z',
        followUpAt: '2026-12-09T10:00:00Z',
      },
      NOW
    );
    expect(result.valid).toBe(true);
    expect(result.value).toMatchObject({
      jobId: 'job-1', subject: 'Your quote', body: 'Attached.', contactEmail: 'customer@example.com',
    });
  });

  it('rejects unlinked notes with a direction, future entries and call-only fields', () => {
    const note = validateCommunicationLog(
      { channel: 'NOTE', direction: 'OUTBOUND', body: 'hi', occurredAt: '2026-12-06T10:00:00Z' },
      NOW
    );
    expect(note.valid).toBe(false);
    expect(note.errors.map((e) => e.code)).toContain('MISSING_LINK');
    expect(note.errors.map((e) => e.code)).toContain('NOTE_MUST_BE_INTERNAL');

    const sms = validateCommunicationLog(
      {
        customerId: 'c1', channel: 'SMS', direction: 'OUTBOUND', body: 'hi',
        contactPhone: '+61 400 000 000', occurredAt: '2026-12-07T10:00:00Z', durationSeconds: 60,
      },
      NOW
    );
    expect(sms.errors.map((e) => e.code)).toEqual(expect.arrayContaining(['OCCURRED_IN_FUTURE', 'DURATION_CALL_ONLY']));

    const call = validateCommunicationLog(
      {
        jobId: 'j1', channel: 'CALL', direction: 'INBOUND', body: 'Spoke.',
        contactPhone: '0400 000 000', occurredAt: '2026-12-06T10:00:00Z', durationSeconds: 300,
      },
      NOW
    );
    expect(call.valid).toBe(true);
  });
});

describe('crew scheduling conflicts', () => {
  const assignments: CrewAssignment[] = [
    { id: 'a1', memberId: 'm1', jobId: 'j1', startsAt: '2026-12-07T08:00:00Z', endsAt: '2026-12-07T12:00:00Z' },
    { id: 'a2', memberId: 'm1', jobId: 'j2', startsAt: '2026-12-07T11:00:00Z', endsAt: '2026-12-07T15:00:00Z' },
    { id: 'a3', memberId: 'm1', jobId: 'j3', startsAt: '2026-12-07T15:00:00Z', endsAt: '2026-12-07T17:00:00Z' },
    { id: 'a4', memberId: 'm2', jobId: 'j4', startsAt: '2026-12-07T09:00:00Z', endsAt: '2026-12-07T10:00:00Z' },
    { id: 'a5', memberId: 'm1', jobId: 'j5', startsAt: '2026-12-07T09:00:00Z', endsAt: '2026-12-07T10:00:00Z', status: 'CANCELLED' },
  ];

  it('detects same-member overlaps only; back-to-back and cancelled are fine', () => {
    const conflicts = detectCrewConflicts(assignments);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      memberId: 'm1', firstAssignmentId: 'a1', secondAssignmentId: 'a2',
      overlapStartsAt: '2026-12-07T11:00:00.000Z', overlapEndsAt: '2026-12-07T12:00:00.000Z',
    });
  });

  it('checks a candidate, ignores itself on reschedule, validates ranges', () => {
    const clash = checkCrewAssignment(
      { id: 'new', memberId: 'm1', jobId: 'j9', startsAt: '2026-12-07T16:00:00Z', endsAt: '2026-12-07T18:00:00Z' },
      assignments
    );
    expect(clash.available).toBe(false);
    expect(clash.conflicts[0].secondAssignmentId).toBe('a3');

    const reschedule = checkCrewAssignment({ ...assignments[0] }, assignments);
    expect(reschedule.conflicts.map((c) => c.secondAssignmentId)).toEqual(['a2']);

    expect(isCrewMemberAvailable('m1', '2026-12-07T17:00:00Z', '2026-12-07T18:00:00Z', assignments)).toBe(true);
    const invalid = checkCrewAssignment(
      { id: 'x', memberId: 'm1', jobId: 'j1', startsAt: '2026-12-07T12:00:00Z', endsAt: '2026-12-07T12:00:00Z' },
      assignments
    );
    expect(invalid.valid).toBe(false);
    expect(invalid.errors[0].code).toBe('END_NOT_AFTER_START');
  });
});

describe('inventory availability, reservation and costing', () => {
  const panels = { id: 'panel', onHand: 100, reserved: 30, unitCostAud: 200, reorderPoint: 80 };
  const inverters = { id: 'inverter', onHand: 5, reserved: 7, unitCostAud: 1500 };

  it('reports availability, low stock, over-reservation and values', () => {
    expect(inventoryAvailability(panels)).toMatchObject({
      available: 70, overReservedBy: 0, isLowStock: true,
      onHandValueAud: 20000, reservedValueAud: 6000, availableValueAud: 14000,
    });
    expect(inventoryAvailability(inverters)).toMatchObject({ available: 0, overReservedBy: 2, reservedValueAud: 7500 });
    expect(inventoryValuation([panels, inverters])).toMatchObject({
      onHandValueAud: 27500, availableValueAud: 14000,
      lowStockItemIds: ['panel'], overReservedItemIds: ['inverter'],
    });
  });

  it('reserves, releases and consumes without mutating the input', () => {
    expect(evaluateReservation(panels, 71)).toMatchObject({ ok: false, shortfall: 1 });
    const reserved = applyReservation(panels, 20);
    expect(reserved.ok).toBe(true);
    expect(reserved.item).toMatchObject({ onHand: 100, reserved: 50 });
    expect(panels.reserved).toBe(30);

    expect(releaseReservation(reserved.item!, 51).ok).toBe(false);
    expect(releaseReservation(reserved.item!, 10).item).toMatchObject({ reserved: 40 });
    expect(consumeReservedStock(reserved.item!, 15).item).toMatchObject({ onHand: 85, reserved: 35 });
    expect(consumeReservedStock(panels, 31).errors[0].code).toBe('CONSUME_EXCEEDS_RESERVED');
  });

  it('costs material lines and flags invalid ones', () => {
    const cost = materialCost([
      { description: 'Panels', quantity: 15, unitCostAud: 200 },
      { description: 'Cable', quantity: 2.5, unitCostAud: 40 },
      { description: 'Bad', quantity: -1, unitCostAud: 10 },
    ]);
    expect(cost.totalAud).toBe(3100);
    expect(cost.lines[0].lineCostAud).toBe(3000);
    expect(cost.errors).toHaveLength(1);
  });
});

describe('DNSP/STC/scheme deadline queues', () => {
  it('combines queues urgency-first, excludes terminal, derives SLA dues', () => {
    const queue = operationsDeadlineQueue(
      {
        dnsp: [
          { id: 'd1', job_id: 'j1', status: 'SUBMITTED', submitted_at: '2026-11-01', dnsps_name: 'Ausgrid' },
          { id: 'd2', job_id: 'j2', status: 'APPROVED', submitted_at: '2026-11-01' },
          { id: 'd3', job_id: 'j3', status: 'REJECTED', submitted_at: '2026-12-01' },
        ],
        stc: [{ id: 's1', job_id: 'j1', claim_status: 'SUBMITTED', submitted_at: '2026-12-01', due_at: '2026-12-08' }],
        schemes: [
          { id: 'sc1', job_id: 'j4', status: 'APPROVED', created_at: '2026-11-01' },
          { id: 'sc2', job_id: 'j5', status: 'PENDING', created_at: '2026-11-15' },
        ],
      },
      NOW,
      { slaDaysByKind: { DNSP: 20 } }
    );
    expect(queue.map((e) => e.id)).toEqual(['d1', 's1', 'd3', 'sc2']);
    expect(queue[0]).toMatchObject({ state: 'OVERDUE', dueSource: 'SLA', daysUntilDue: -15 });
    expect(queue[1]).toMatchObject({ state: 'DUE_SOON', dueSource: 'EXPLICIT', daysUntilDue: 2 });
    // No SLA configured for schemes: no invented deadline.
    expect(queue[3]).toMatchObject({ state: 'NO_DEADLINE', effectiveDueAt: null, ageDays: 21 });
  });

  it('keeps on-track work behind due-soon work', () => {
    const queue = buildDeadlineQueue(
      [
        { id: 'later', jobId: 'j1', kind: 'STC', status: 'READY', dueAt: '2027-01-15' },
        { id: 'soon', jobId: 'j2', kind: 'STC', status: 'READY', dueAt: '2026-12-07' },
      ],
      NOW
    );
    expect(queue.map((e) => [e.id, e.state])).toEqual([['soon', 'DUE_SOON'], ['later', 'ON_TRACK']]);
  });
});

describe('design checks', () => {
  const goodDesign = {
    phaseType: 'SINGLE' as const,
    systemKw: 6.6,
    panelQty: 15,
    panelKwEach: 0.44,
    inverterKw: 5,
    inverterQty: 1,
    inverterPhaseType: 'SINGLE' as const,
    exportLimitKw: 5,
    standardExportLimitKw: 5,
    strings: [
      {
        id: 's1', panelsInSeries: 10, panelVoc: 41, panelVmp: 34.5,
        vocTempCoeffPerC: -0.0027, vmpTempCoeffPerC: -0.0034, minCellTempC: 0, maxCellTempC: 65,
      },
    ],
    inverterMaxDcVoltage: 600,
    inverterMpptMinVoltage: 90,
    inverterMpptMaxVoltage: 450,
    equipment: [{ name: 'Panel X', cecApproved: true, cecListingRef: 'CEC-123' }],
  };

  it('passes a coherent design and computes cold Voc / hot Vmp', () => {
    const result = evaluateDesignChecks(goodDesign);
    expect(result.ok).toBe(true);
    expect(result.checks.every((c) => c.status === 'PASS')).toBe(true);
    expect(result.computed).toMatchObject({ arrayKw: 6.6, inverterKwTotal: 5, dcAcRatio: 1.32 });
    expect(result.computed.strings[0]).toEqual({ id: 's1', coldVoc: 437.7, operatingVoltage: 298.1 });
  });

  it('fails over-voltage strings, export above inverter, phase mismatch and non-CEC gear', () => {
    const result = evaluateDesignChecks({
      ...goodDesign,
      inverterPhaseType: 'THREE',
      exportLimitKw: 6,
      strings: [{ ...goodDesign.strings[0], panelsInSeries: 15 }],
      equipment: [{ name: 'Panel Y', cecApproved: false }],
    });
    expect(result.ok).toBe(false);
    const byKey = Object.fromEntries(result.checks.map((c) => [c.key, c.status]));
    expect(byKey['string:s1:voc']).toBe('FAIL'); // 15 x 41 V cold-corrected > 600 V
    expect(byKey['export_limit']).toBe('FAIL');
    expect(byKey['phase_match']).toBe('FAIL');
    expect(byKey['cec:Panel Y']).toBe('FAIL');
  });

  it('warns (not fails) on export above standard, missing CEC ref and phase imbalance', () => {
    const result = evaluateDesignChecks({
      ...goodDesign,
      phaseType: 'THREE',
      inverterPhaseType: 'THREE',
      inverterKw: 10,
      exportLimitKw: 9,
      standardExportLimitKw: 5,
      perPhaseExportKw: [5, 2, 2],
      equipment: [{ name: 'Inverter Z', cecApproved: true, cecListingRef: '' }],
    });
    expect(result.ok).toBe(true);
    const byKey = Object.fromEntries(result.checks.map((c) => [c.key, c.status]));
    expect(byKey['export_limit']).toBe('WARN');
    expect(byKey['phase_balance']).toBe('WARN');
    expect(byKey['cec:Inverter Z']).toBe('WARN');
  });
});

describe('service and warranty', () => {
  it('classifies due service and queues open work first', () => {
    const records = [
      { id: 'sv1', serviceType: 'WARRANTY_CHECK' as const, status: 'OPEN' as const, dueDate: '2026-12-20' },
      { id: 'sv2', serviceType: 'BATTERY_HEALTH' as const, status: 'OPEN' as const, dueDate: '2026-11-30' },
      { id: 'sv3', serviceType: 'WARRANTY_CHECK' as const, status: 'DONE' as const, dueDate: '2026-11-01' },
    ];
    expect(classifyServiceDue(records[1], NOW)).toMatchObject({ state: 'OVERDUE', daysUntilDue: -6 });
    expect(classifyServiceDue(records[0], NOW).state).toBe('DUE_SOON');
    expect(serviceQueue(records, NOW).map((c) => c.record.id)).toEqual(['sv2', 'sv1']);
  });

  it('computes warranty expiry (leap-clamped) and status', () => {
    expect(computeWarrantyExpiryDate('2024-02-29', 5)).toBe('2029-02-28');
    expect(computeWarrantyExpiryDate('2026-12-06', 10)).toBe('2036-12-06');
    expect(warrantyStatus('2026-12-01', NOW)).toMatchObject({ state: 'EXPIRED', daysRemaining: -5 });
    expect(warrantyStatus('2027-01-15', NOW).state).toBe('EXPIRING_SOON');
    expect(warrantyStatus('2030-01-01', NOW).state).toBe('ACTIVE');
    expect(warrantyStatus(null, NOW)).toEqual({ state: 'UNKNOWN', daysRemaining: null });
  });

  it('gates technician assignment and summarises costs', () => {
    expect(canAssignServiceTechnician({ id: 'u1', role: 'INSTALLER', isActive: true }, NOW).ok).toBe(true);
    expect(canAssignServiceTechnician({ id: 'u2', role: 'VIEWER', isActive: true }, NOW).reasons[0].code).toBe('ROLE_NOT_ELIGIBLE');
    expect(
      canAssignServiceTechnician({ id: 'u3', role: 'INSTALLER', isActive: false, accreditationExpiresAt: '2026-01-01' }, NOW)
        .reasons.map((r) => r.code)
    ).toEqual(['INACTIVE', 'ACCREDITATION_EXPIRED']);

    const summary = serviceCostSummary([
      {
        id: 'a', serviceType: 'WARRANTY_CHECK', status: 'DONE', dueDate: '2026-11-01',
        coveredByWarranty: true, labourCostAud: 200, partsCostAud: 50,
      },
      {
        id: 'b', serviceType: 'INVERTER_REPLACEMENT', status: 'OPEN', dueDate: '2026-12-20',
        labourCostAud: 300, partsCostAud: 1200, travelCostAud: 100, customerChargeAud: 1600,
      },
    ]);
    expect(summary).toMatchObject({
      recordCount: 2, completedCount: 1, openCount: 1, totalCostAud: 1850,
      completedCostAud: 250, openEstimatedCostAud: 1600, warrantyCoveredCostAud: 250,
      chargeableCostAud: 1600, customerChargesAud: 1600, averageCompletedCostAud: 250,
    });
    expect(summary.byType.WARRANTY_CHECK).toEqual({ count: 1, costAud: 250 });
  });
});

describe('reporting aggregates', () => {
  it('reports pipeline counts/values and excludes archived jobs', () => {
    const report = pipelineReport([
      { status: 'LEAD', estimatedValueAud: 10000 },
      { status: 'QUOTE', estimatedValueAud: 20000 },
      { status: 'CONTRACT', estimatedValueAud: 30000 },
      { status: 'PAID', estimatedValueAud: 40000 },
      { status: 'CANCELLED', estimatedValueAud: 5000 },
      { status: 'LEAD', estimatedValueAud: 99999, archived_at: '2026-01-01' },
    ]);
    expect(report).toMatchObject({
      totalJobs: 5, totalValueAud: 105000, openJobs: 3, openValueAud: 60000,
      contractedJobs: 2, contractedValueAud: 70000, paidJobs: 1, cancelledJobs: 1,
      snapshotContractRatePct: 50,
    });
    expect(report.byStatus.find((s) => s.status === 'LEAD')).toEqual({ status: 'LEAD', count: 1, valueAud: 10000 });
  });

  it('ages receivables and separates draft/paid', () => {
    const report = receivablesReport(
      [
        { status: 'SENT', total: 1000, due_date: '2026-12-20' },
        { status: 'SENT', total: 2000, due_date: '2026-11-20' },
        { status: 'OVERDUE', total: 3000, due_date: '2026-09-01' },
        { status: 'DRAFT', total: 500, due_date: null },
        { status: 'PAID', total: 4000, due_date: '2026-10-01' },
      ],
      NOW
    );
    expect(report).toMatchObject({
      outstandingCount: 3, outstandingAud: 6000, overdueCount: 2, overdueAud: 5000,
      draftAud: 500, paidAud: 4000,
    });
    expect(report.ageing.current).toEqual({ count: 1, totalAud: 1000 });
    expect(report.ageing.days1To30).toEqual({ count: 1, totalAud: 2000 });
    expect(report.ageing.days90Plus).toEqual({ count: 1, totalAud: 3000 });
  });

  it('ages pending STC claims by submission date', () => {
    const report = stcAgeingReport(
      [
        { claim_status: 'SUBMITTED', stc_count: 40, stc_value: 1000, submitted_at: '2026-10-01' },
        { claim_status: 'READY', stc_count: 20, stc_value: 500, submitted_at: null, created_at: '2026-12-01' },
        { claim_status: 'APPROVED', stc_count: 45, stc_value: 2000, submitted_at: '2026-08-01' },
        { claim_status: 'FAILED', stc_count: 10, stc_value: 300, submitted_at: null, created_at: null },
      ],
      NOW
    );
    expect(report).toMatchObject({
      totalClaims: 4, totalStcs: 115, totalValueAud: 3800,
      pendingClaims: 3, pendingStcs: 70, pendingValueAud: 1800, approvedValueAud: 2000,
    });
    expect(report.ageing.days61To90).toEqual({ count: 1, totalAud: 1000 });
    expect(report.ageing.days0To30).toEqual({ count: 1, totalAud: 500 });
    expect(report.ageing.unknownAge).toEqual({ count: 1, totalAud: 300 });
  });

  it('reports margin per job and in aggregate, null pct on zero revenue', () => {
    expect(jobMargin(10000, 7500)).toEqual({
      revenueAud: 10000, directCostAud: 7500, grossProfitAud: 2500, marginPct: 25,
    });
    expect(jobMargin(0, 100).marginPct).toBeNull();
    const report = marginReport([
      { id: 'j1', revenueAud: 10000, directCostAud: 7500 },
      { id: 'j2', revenueAud: 5000, directCostAud: 6000 },
    ]);
    expect(report).toMatchObject({
      revenueAud: 15000, directCostAud: 13500, grossProfitAud: 1500, marginPct: 10, lossMakingCount: 1,
    });
    expect(report.rows[1].marginPct).toBe(-20);
  });
});

describe('member role / deactivate / remove policy', () => {
  const owner: MemberPolicySubject = { id: 'owner', companyId: 'c1', role: 'OWNER', isActive: true };
  const admin: MemberPolicySubject = { id: 'admin', companyId: 'c1', role: 'ADMIN', isActive: true };
  const sales: MemberPolicySubject = { id: 'sales', companyId: 'c1', role: 'SALES', isActive: true };
  const inactiveInstaller: MemberPolicySubject = { id: 'inst', companyId: 'c1', role: 'INSTALLER', isActive: false };
  const members = [owner, admin, sales, inactiveInstaller];

  it('lets owners manage roles; admins cannot grant admin/owner or manage peers', () => {
    expect(canChangeMemberRole(owner, sales, 'OFFICE', members)).toBe(true);
    expect(canChangeMemberRole(owner, sales, 'ADMIN', members)).toBe(true);
    expect(canChangeMemberRole(admin, sales, 'OFFICE', members)).toBe(true);
    expect(evaluateMemberAction(admin, sales, 'CHANGE_ROLE', members, { newRole: 'ADMIN' }).reasons[0].code)
      .toBe('ADMIN_CANNOT_GRANT_ADMIN_OR_OWNER');
    expect(evaluateMemberAction(admin, owner, 'DEACTIVATE', members).reasons.map((r) => r.code))
      .toContain('ADMIN_CANNOT_MANAGE_PEER_OR_OWNER');
    expect(canChangeMemberRole(sales, admin, 'VIEWER', members)).toBe(false);
  });

  it('protects the last active owner and blocks self-actions', () => {
    expect(isLastActiveOwner(owner, members)).toBe(true);
    const secondOwner: MemberPolicySubject = { id: 'owner2', companyId: 'c1', role: 'OWNER', isActive: true };
    expect(isLastActiveOwner(owner, [...members, secondOwner])).toBe(false);
    expect(canDeactivateMember(secondOwner, owner, [...members, secondOwner])).toBe(true);

    expect(evaluateMemberAction(owner, owner, 'DEACTIVATE', members).reasons.map((r) => r.code))
      .toEqual(expect.arrayContaining(['SELF_ACTION_NOT_ALLOWED', 'LAST_ACTIVE_OWNER']));
    expect(evaluateMemberAction(secondOwner, owner, 'CHANGE_ROLE', members, { newRole: 'ADMIN' }).reasons[0].code)
      .toBe('LAST_ACTIVE_OWNER');
  });

  it('requires deactivation before removal and no open assignments', () => {
    expect(evaluateMemberAction(owner, sales, 'REMOVE', members).reasons[0].code).toBe('DEACTIVATE_BEFORE_REMOVE');
    expect(canRemoveMember(owner, inactiveInstaller, members)).toBe(true);
    expect(evaluateMemberAction(owner, inactiveInstaller, 'REMOVE', members, { openAssignmentCount: 2 }).reasons[0].code)
      .toBe('OPEN_ASSIGNMENTS_BLOCK_REMOVE');

    const deactivate = evaluateMemberAction(owner, sales, 'DEACTIVATE', members, { openAssignmentCount: 3 });
    expect(deactivate.allowed).toBe(true);
    expect(deactivate.warnings[0].code).toBe('OPEN_ASSIGNMENTS');

    expect(evaluateMemberAction(owner, inactiveInstaller, 'REACTIVATE', members).allowed).toBe(true);
    expect(evaluateMemberAction(owner, sales, 'REACTIVATE', members).reasons[0].code).toBe('ALREADY_ACTIVE');
    expect(
      evaluateMemberAction(owner, { ...sales, companyId: 'other' }, 'DEACTIVATE', members).reasons[0].code
    ).toBe('CROSS_COMPANY');
  });
});
