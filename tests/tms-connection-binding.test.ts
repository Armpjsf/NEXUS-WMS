import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveTmsConnectionId } from '@/lib/tms';

describe('resolveTmsConnectionId', () => {
  const origJson = process.env.NEXUS_CONNECTION_IDS_JSON;
  const origSingle = process.env.NEXUS_CONNECTION_ID;

  beforeEach(() => {
    delete process.env.NEXUS_CONNECTION_IDS_JSON;
    delete process.env.NEXUS_CONNECTION_ID;
  });

  afterEach(() => {
    if (origJson === undefined) delete process.env.NEXUS_CONNECTION_IDS_JSON;
    else process.env.NEXUS_CONNECTION_IDS_JSON = origJson;

    if (origSingle === undefined) delete process.env.NEXUS_CONNECTION_ID;
    else process.env.NEXUS_CONNECTION_ID = origSingle;
  });

  it('returns per-org connection ID from NEXUS_CONNECTION_IDS_JSON', () => {
    process.env.NEXUS_CONNECTION_IDS_JSON = JSON.stringify({
      'org-alpha': ' conn-alpha-prod ',
      'org-beta': 'conn-beta-prod',
    });
    process.env.NEXUS_CONNECTION_ID = 'conn-global-fallback';

    expect(resolveTmsConnectionId('org-alpha')).toBe('conn-alpha-prod');
    expect(resolveTmsConnectionId(' org-beta ')).toBe('conn-beta-prod');
  });

  it('falls back to NEXUS_CONNECTION_ID when orgId is not in NEXUS_CONNECTION_IDS_JSON', () => {
    process.env.NEXUS_CONNECTION_IDS_JSON = JSON.stringify({
      'org-alpha': 'conn-alpha-prod',
    });
    process.env.NEXUS_CONNECTION_ID = ' conn-global-fallback ';

    expect(resolveTmsConnectionId('org-gamma')).toBe('conn-global-fallback');
    expect(resolveTmsConnectionId(null)).toBe('conn-global-fallback');
    expect(resolveTmsConnectionId(undefined)).toBe('conn-global-fallback');
  });

  it('falls back to NEXUS_CONNECTION_ID when entry in NEXUS_CONNECTION_IDS_JSON is empty or non-string', () => {
    process.env.NEXUS_CONNECTION_IDS_JSON = JSON.stringify({
      'org-empty': '   ',
      'org-num': 123,
    });
    process.env.NEXUS_CONNECTION_ID = 'conn-global-fallback';

    expect(resolveTmsConnectionId('org-empty')).toBe('conn-global-fallback');
    expect(resolveTmsConnectionId('org-num')).toBe('conn-global-fallback');
  });

  it('does not throw and falls back safely when NEXUS_CONNECTION_IDS_JSON is malformed', () => {
    process.env.NEXUS_CONNECTION_IDS_JSON = '{not-valid-json';
    process.env.NEXUS_CONNECTION_ID = 'conn-global-fallback';

    expect(() => resolveTmsConnectionId('org-alpha')).not.toThrow();
    expect(resolveTmsConnectionId('org-alpha')).toBe('conn-global-fallback');

    delete process.env.NEXUS_CONNECTION_ID;
    expect(resolveTmsConnectionId('org-alpha')).toBe('conn-wms-tms-org-alpha');
  });

  it('does not throw and falls back when NEXUS_CONNECTION_IDS_JSON is non-object JSON', () => {
    process.env.NEXUS_CONNECTION_IDS_JSON = '["conn-a"]';
    expect(() => resolveTmsConnectionId('0')).not.toThrow();
    expect(resolveTmsConnectionId('0')).toBe('conn-wms-tms-0');
  });

  it('falls back to conn-wms-tms-<orgId> or conn-wms-tms-default when no env vars are configured', () => {
    expect(resolveTmsConnectionId('org-alpha')).toBe('conn-wms-tms-org-alpha');
    expect(resolveTmsConnectionId('')).toBe('conn-wms-tms-default');
    expect(resolveTmsConnectionId(null)).toBe('conn-wms-tms-default');
    expect(resolveTmsConnectionId(undefined)).toBe('conn-wms-tms-default');
  });
});
