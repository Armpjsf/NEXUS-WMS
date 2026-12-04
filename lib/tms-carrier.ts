/**
 * Client-safe carrier classification helpers shared between UI components and TMS backend.
 * Must stay pure TypeScript with no Node or server-only imports.
 */

// Known third-party couriers: a name like "บริษัท เคอรี่ เอ็กซ์เพรส จำกัด" contains "บริษัท"
// but must never be dispatched to the company's own TMS fleet.
export const THIRD_PARTY_COURIER_RE =
  /flash|kerry|เคอรี่|j&t|jnt|ninja|นินจา|dhl|scg|best\s*express|shopee\s*express|lazada|ไปรษณีย์|thailand\s*post|thaipost|\bems\b|ไปรษณีย์ไทย|nim\s*express|ขนส่งเอกชน|3pl/i;

/**
 * Checks if the carrier name represents the internal company delivery fleet (Own Fleet / TMS ePOD).
 * Matches: 'รถขนส่งบริษัท', 'รถคลังจัดส่งเอง', 'Company Fleet', 'FLEET', 'OWN_FLEET', 'จัดส่งเอง'.
 */
export function isCompanyFleetCarrier(carrier?: string | null): boolean {
  if (!carrier) return false;
  const c = carrier.trim().toLowerCase();
  if (THIRD_PARTY_COURIER_RE.test(c)) return false;
  return (
    c.includes('บริษัท') ||
    c.includes('จัดส่งเอง') ||
    c.includes('fleet') ||
    c === 'own_fleet'
  );
}
