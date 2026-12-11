import { describe, expect, it } from 'vitest';
import { appendBranchToHref } from '@/lib/branchClient';
import { enforceAllowedBranch, isTxInBranch, readBranchFromRequest } from '@/lib/branches';

describe('branch switching helpers', () => {
  it('appendBranchToHref preserves path, existing query params, and hashes without duplicating branchId', () => {
    expect(appendBranchToHref('/dashboard', 'PTE')).toBe('/dashboard?branchId=PTE');
    expect(appendBranchToHref('/inventory?status=LOW', 'SKN')).toBe('/inventory?status=LOW&branchId=SKN');
    expect(appendBranchToHref('/inventory/map#section', 'CNX')).toBe('/inventory/map?branchId=CNX#section');
    expect(appendBranchToHref('/ops/orders?branchId=ESA', 'PTE')).toBe('/ops/orders?branchId=ESA');
    expect(appendBranchToHref('https://example.com/a', 'PTE')).toBe('https://example.com/a');
    expect(appendBranchToHref('/dashboard', '')).toBe('/dashboard');
  });

  it('readBranchFromRequest prefers query param over wms_branch_id cookie', () => {
    const reqQuery = new Request('https://localhost/api/dashboard?branchId=PTE', {
      headers: { cookie: 'other=1; wms_branch_id=SKN' },
    });
    expect(readBranchFromRequest(reqQuery)).toBe('PTE');

    const reqCookie = new Request('https://localhost/api/dashboard', {
      headers: { cookie: 'foo=bar; wms_branch_id=CNX; baz=qux' },
    });
    expect(readBranchFromRequest(reqCookie)).toBe('CNX');

    const reqNone = new Request('https://localhost/api/dashboard');
    expect(readBranchFromRequest(reqNone)).toBeNull();
  });

  it('isTxInBranch isolates non-URT branch transactions while preserving legacy URT rows', () => {
    const branches = ['URT', 'PTE', 'SKN', 'ESA', 'CNX'];

    const pteTx = { location: 'PTE-A-01-01', doc_ref: 'TX-SEED-PTE-2612-01' };
    const urtLegacyTx = { location: 'C-002', doc_ref: 'ORD-2026-0001' };
    const urtSeedTx = { location: 'E-001', doc_ref: 'TX-SEED-URT-2612-02' };

    expect(isTxInBranch(pteTx, 'PTE', branches)).toBe(true);
    expect(isTxInBranch(pteTx, 'SKN', branches)).toBe(false);
    expect(isTxInBranch(pteTx, 'URT', branches)).toBe(false);

    expect(isTxInBranch(urtLegacyTx, 'URT', branches)).toBe(true);
    expect(isTxInBranch(urtLegacyTx, 'PTE', branches)).toBe(false);

    expect(isTxInBranch(urtSeedTx, 'URT', branches)).toBe(true);
    expect(isTxInBranch(urtSeedTx, 'CNX', branches)).toBe(false);
  });

  it('enforceAllowedBranch clamps unauthorized or wildcard requests to the first allowed branch while allowing wildcard users through', () => {
    expect(enforceAllowedBranch('URT', ['PTE'])).toBe('PTE');
    expect(enforceAllowedBranch('ALL', ['PTE'])).toBe('PTE');
    expect(enforceAllowedBranch(null, ['PTE'])).toBe('PTE');
    expect(enforceAllowedBranch('pte', ['PTE'])).toBe('PTE');
    expect(enforceAllowedBranch('SKN', ['PTE', 'SKN'])).toBe('SKN');
    expect(enforceAllowedBranch('URT', ['PTE', 'SKN'])).toBe('PTE');

    expect(enforceAllowedBranch('URT', ['*'])).toBe('URT');
    expect(enforceAllowedBranch('ALL', ['*'])).toBe('ALL');
    expect(enforceAllowedBranch('PTE', ['*'])).toBe('PTE');
    expect(enforceAllowedBranch(null, ['*'])).toBeNull();
    expect(enforceAllowedBranch('URT', undefined)).toBe('URT');
  });
});
