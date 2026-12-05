import { describe, expect, it } from 'vitest';
import { parsePhotoGps } from '../server/routes.ts';

describe('Photo GPS parsing (server-side, evidence integrity)', () => {
  it('accepts a valid Sydney coordinate pair', () => {
    expect(parsePhotoGps({ gps_lat: '-33.8688', gps_lng: '151.2093' })).toEqual({
      gpsLat: -33.8688,
      gpsLng: 151.2093,
      hasGps: true,
    });
  });

  it('accepts numeric (non-string) coordinates', () => {
    expect(parsePhotoGps({ gps_lat: -33.8688, gps_lng: 151.2093 }).hasGps).toBe(true);
  });

  it('rejects a half-coordinate (lat only) as GPS missing', () => {
    expect(parsePhotoGps({ gps_lat: '-33.8688' })).toEqual({
      gpsLat: null,
      gpsLng: null,
      hasGps: false,
    });
  });

  it('rejects non-numeric coordinates', () => {
    expect(parsePhotoGps({ gps_lat: 'abc', gps_lng: '151.2093' }).hasGps).toBe(false);
    expect(parsePhotoGps({ gps_lat: '', gps_lng: '' }).hasGps).toBe(false);
  });

  it('rejects out-of-range coordinates instead of claiming GPS', () => {
    expect(parsePhotoGps({ gps_lat: '91', gps_lng: '151.2093' }).hasGps).toBe(false);
    expect(parsePhotoGps({ gps_lat: '-33.8688', gps_lng: '181' }).hasGps).toBe(false);
  });

  it('accepts the exact range boundaries', () => {
    expect(parsePhotoGps({ gps_lat: '-90', gps_lng: '180' }).hasGps).toBe(true);
    expect(parsePhotoGps({ gps_lat: '90', gps_lng: '-180' }).hasGps).toBe(true);
  });

  it('treats a missing body as GPS missing', () => {
    expect(parsePhotoGps(undefined).hasGps).toBe(false);
    expect(parsePhotoGps({}).hasGps).toBe(false);
  });
});
