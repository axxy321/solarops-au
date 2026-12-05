import { describe, expect, it } from 'vitest';
import { suggestDnspForPostcode } from '../src/shared/compliance.ts';

/**
 * Round 2, bug 5 — postcode-to-DNSP default.
 * Live report (5 Dec 2026): Sydney postcode 2000 auto-defaulted to
 * "Essential Energy (NSW)" — Ausgrid territory. The old default was the
 * first DNSP in an arbitrarily ordered list for the state.
 */
const DIRECTORY = [
  { dnsps_name: 'Ausgrid', state: 'NSW' },
  { dnsps_name: 'Endeavour Energy', state: 'NSW' },
  { dnsps_name: 'Essential Energy', state: 'NSW' },
  { dnsps_name: 'Energex', state: 'QLD' },
  { dnsps_name: 'Ergon Energy', state: 'QLD' },
  { dnsps_name: 'SA Power Networks', state: 'SA' },
  { dnsps_name: 'CitiPower', state: 'VIC' },
  { dnsps_name: 'Powercor', state: 'VIC' },
  { dnsps_name: 'United Energy', state: 'VIC' },
  { dnsps_name: 'Jemena', state: 'VIC' },
  { dnsps_name: 'AusNet Services', state: 'VIC' },
  { dnsps_name: 'Evoenergy', state: 'ACT' },
  { dnsps_name: 'TasNetworks', state: 'TAS' },
  { dnsps_name: 'Western Power', state: 'WA' },
];

describe('suggestDnspForPostcode (round 2, bug 5)', () => {
  it('Sydney 2000 resolves to Ausgrid, not Essential Energy', () => {
    expect(suggestDnspForPostcode('2000', DIRECTORY)).toBe('Ausgrid');
  });

  it('covers the Ausgrid footprint: North Shore, Central Coast, Hunter', () => {
    expect(suggestDnspForPostcode('2060', DIRECTORY)).toBe('Ausgrid'); // North Sydney
    expect(suggestDnspForPostcode('2090', DIRECTORY)).toBe('Ausgrid'); // Northern Beaches
    expect(suggestDnspForPostcode('2233', DIRECTORY)).toBe('Ausgrid'); // Sutherland Shire
    expect(suggestDnspForPostcode('2250', DIRECTORY)).toBe('Ausgrid'); // Central Coast
    expect(suggestDnspForPostcode('2300', DIRECTORY)).toBe('Ausgrid'); // Newcastle/Hunter
  });

  it('covers Endeavour Energy: Greater Western Sydney, Illawarra, South Coast, Blue Mountains', () => {
    expect(suggestDnspForPostcode('2170', DIRECTORY)).toBe('Endeavour Energy'); // Liverpool
    expect(suggestDnspForPostcode('2150', DIRECTORY)).toBe('Endeavour Energy'); // Parramatta
    expect(suggestDnspForPostcode('2500', DIRECTORY)).toBe('Endeavour Energy'); // Wollongong
    expect(suggestDnspForPostcode('2540', DIRECTORY)).toBe('Endeavour Energy'); // Nowra
    expect(suggestDnspForPostcode('2780', DIRECTORY)).toBe('Endeavour Energy'); // Katoomba
  });

  it('regional NSW falls back to Essential Energy', () => {
    expect(suggestDnspForPostcode('2640', DIRECTORY)).toBe('Essential Energy'); // Albury
    expect(suggestDnspForPostcode('2800', DIRECTORY)).toBe('Essential Energy'); // Orange
    expect(suggestDnspForPostcode('2650', DIRECTORY)).toBe('Essential Energy'); // Wagga Wagga
  });

  it('covers Queensland: SEQ is Energex, the rest is Ergon', () => {
    expect(suggestDnspForPostcode('4000', DIRECTORY)).toBe('Energex'); // Brisbane
    expect(suggestDnspForPostcode('4217', DIRECTORY)).toBe('Energex'); // Gold Coast
    expect(suggestDnspForPostcode('4551', DIRECTORY)).toBe('Energex'); // Sunshine Coast
    expect(suggestDnspForPostcode('4350', DIRECTORY)).toBe('Ergon Energy'); // Toowoomba
    expect(suggestDnspForPostcode('4700', DIRECTORY)).toBe('Ergon Energy'); // Rockhampton
    expect(suggestDnspForPostcode('4810', DIRECTORY)).toBe('Ergon Energy'); // Townsville
  });

  it('covers the single-network states and territories', () => {
    expect(suggestDnspForPostcode('5000', DIRECTORY)).toBe('SA Power Networks');
    expect(suggestDnspForPostcode('2600', DIRECTORY)).toBe('Evoenergy');
    expect(suggestDnspForPostcode('2900', DIRECTORY)).toBe('Evoenergy');
    expect(suggestDnspForPostcode('7000', DIRECTORY)).toBe('TasNetworks');
    expect(suggestDnspForPostcode('6000', DIRECTORY)).toBe('Western Power');
  });

  it('covers the well-established VIC anchors', () => {
    expect(suggestDnspForPostcode('3000', DIRECTORY)).toBe('CitiPower'); // Melbourne CBD
    expect(suggestDnspForPostcode('3200', DIRECTORY)).toBe('United Energy'); // south-east inner
    expect(suggestDnspForPostcode('3220', DIRECTORY)).toBe('Powercor'); // Geelong
    expect(suggestDnspForPostcode('3350', DIRECTORY)).toBe('Powercor'); // Ballarat
    expect(suggestDnspForPostcode('3810', DIRECTORY)).toBe('AusNet Services'); // Pakenham
  });

  it('returns null when the postcode has no mapped network or is not a postcode', () => {
    expect(suggestDnspForPostcode('3125', DIRECTORY)).toBeNull(); // VIC gap between anchors
    expect(suggestDnspForPostcode('0800', DIRECTORY)).toBeNull(); // NT has no DNSP in the directory
    expect(suggestDnspForPostcode('', DIRECTORY)).toBeNull();
    expect(suggestDnspForPostcode('abcd', DIRECTORY)).toBeNull();
  });

  it('returns null when the mapped DNSP is not in the loaded directory', () => {
    expect(suggestDnspForPostcode('2000', [{ dnsps_name: 'Essential Energy', state: 'NSW' }])).toBeNull();
  });
});
