import { describe, expect, it } from 'vitest';
import { resolveAuthRouteState } from '../src/lib/authRouting.ts';
import { formatDateAU, formatDateTimeAU } from '../src/lib/formatDate.ts';
import { siteSurveySchema, surveyCompletionBlockers } from '../src/shared/validators.ts';

const completeSurvey = {
  roof_type: 'Colorbond Metal',
  roof_pitch: 22,
  roof_azimuth: 'North (0 deg)',
  meter_number: '1234567890',
  phase_type: 'SINGLE' as const,
  survey_date: '2026-12-06',
  is_complete: true,
};

describe('E2E issues — auth route guard', () => {
  it('never routes to onboarding before the profile resolves, even if loading toggles off', () => {
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: true,
        hasActiveCompany: false,
        schemaNotInitialized: false,
        profileLoading: false,
        profileResolved: false,
        profileError: false,
      })
    ).toBe('resolving-profile');
  });

  it('routes onboarded user to workspace and company-less user to onboarding after resolution', () => {
    const base = {
      loading: false,
      hasSession: true,
      schemaNotInitialized: false,
      profileLoading: false,
      profileResolved: true,
      profileError: false,
    };
    expect(resolveAuthRouteState({ ...base, hasActiveCompany: true })).toBe('workspace');
    expect(resolveAuthRouteState({ ...base, hasActiveCompany: false })).toBe('onboarding');
  });
});

describe('E2E issues — survey completion', () => {
  it('flags blank NMI and unsaved design as incomplete', () => {
    const blockers = surveyCompletionBlockers({ ...completeSurvey, meter_number: '' }, false);
    expect(blockers).toContain('Meter / NMI number is required');
    expect(blockers.some((b) => b.includes('design is not saved'))).toBe(true);
  });

  it('allows partial survey saving but rejects marking it complete', () => {
    const partial = { ...completeSurvey, meter_number: '', is_complete: false };
    expect(siteSurveySchema.safeParse(partial).success).toBe(true);
    expect(siteSurveySchema.safeParse({ ...partial, is_complete: true }).success).toBe(false);
  });

  it('defaults is_complete to false and accepts a genuinely complete survey', () => {
    const { is_complete: _ignored, ...rest } = completeSurvey;
    const parsed = siteSurveySchema.parse(rest);
    expect(parsed.is_complete).toBe(false);
    expect(siteSurveySchema.safeParse(completeSurvey).success).toBe(true);
    expect(surveyCompletionBlockers(completeSurvey, true)).toEqual([]);
  });
});

describe('E2E issues — Australian dates', () => {
  it('formats date-only values as dd/mm/yyyy without timezone shift', () => {
    expect(formatDateAU('2026-12-06')).toBe('06/12/2026');
    expect(formatDateAU(null)).toBe('—');
    expect(formatDateAU('not-a-date')).toBe('—');
  });

  it('formats datetimes in en-AU', () => {
    expect(formatDateTimeAU('2026-12-06T01:02:00.000Z')).toMatch(/06\/12\/2026/);
  });
});
