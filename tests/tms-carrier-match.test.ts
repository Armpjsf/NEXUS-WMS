import { describe, it, expect } from 'vitest';
import { isCompanyFleetCarrier } from '@/lib/tms';
import { isCompanyFleetCarrier as isCompanyFleetCarrierClient } from '@/lib/tms-carrier';

describe('isCompanyFleetCarrier', () => {
  it.each([
    'รถขนส่งบริษัท (จัดส่งเอง)',
    'รถขนส่งของบริษัท (จัดส่งเอง)',
    'OWN_FLEET',
    'own_fleet',
    'Company Fleet',
  ])('accepts own-fleet carrier %s', (c) => expect(isCompanyFleetCarrier(c)).toBe(true));

  it.each([
    'บริษัท เคอรี่ เอ็กซ์เพรส (ประเทศไทย) จำกัด',
    'Flash Express',
    'J&T Express',
    'บริษัท ไปรษณีย์ไทย จำกัด',
    'EMS',
    'DHL',
    'Kerry Fleet',
    '',
    null,
    undefined,
  ])('rejects third-party/empty carrier %s', (c) => expect(isCompanyFleetCarrier(c as any)).toBe(false));

  it('exports the exact same function from lib/tms-carrier and lib/tms', () => {
    expect(isCompanyFleetCarrier).toBe(isCompanyFleetCarrierClient);
  });
});
