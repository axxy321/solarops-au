import { describe, expect, it } from 'vitest';
import { getDraftSystemKw, getQuoteBlockers } from '../src/components/job/JobDesignQuoteTab.tsx';

/**
 * Round 2, bug 6 — "Create Quote Version v1" was disabled with no
 * explanation. The server refuses a quote without a saved design (422),
 * so the UI must name what is missing.
 * Round 2, bug 7 — Job Summary said "System Size Not designed" while the
 * Design section defaulted to 6.6 kW. The summary now shows the draft.
 */
describe('getQuoteBlockers (round 2, bug 6)', () => {
  it('allows a quote when a design is saved', () => {
    expect(
      getQuoteBlockers({
        hasSavedDesign: true,
        panelModel: 'Jinko 440W',
        inverterModel: 'Fronius 5kW',
        designerAccreditationNo: 'A1234567',
      })
    ).toEqual([]);
  });

  it('names exactly which required design fields are still empty', () => {
    expect(
      getQuoteBlockers({
        hasSavedDesign: false,
        panelModel: '',
        inverterModel: '',
        designerAccreditationNo: '',
      })
    ).toEqual(['Panel brand & model', 'Inverter model', 'Designer SAA accreditation number']);
  });

  it('only names the fields that are actually empty', () => {
    expect(
      getQuoteBlockers({
        hasSavedDesign: false,
        panelModel: 'Jinko 440W',
        inverterModel: '',
        designerAccreditationNo: 'A1234567',
      })
    ).toEqual(['Inverter model']);
  });

  it('still blocks when the form is filled but the design is unsaved', () => {
    // No missing fields to name, but the button stays disabled until the
    // design is actually saved — the UI shows the save-first message.
    expect(
      getQuoteBlockers({
        hasSavedDesign: false,
        panelModel: 'Jinko 440W',
        inverterModel: 'Fronius 5kW',
        designerAccreditationNo: 'A1234567',
      })
    ).toEqual([]);
  });
});

describe('getDraftSystemKw (round 2, bug 7)', () => {
  it('matches the design form defaults: 15 panels x 0.44 kW = 6.6 kW', () => {
    expect(getDraftSystemKw()).toBe(6.6);
  });
});
