import { describe, expect, it } from 'vitest';
import {
  branchCodeToLabel,
  branchLabelToCode,
  normalizePortableCompanyProfile,
} from '@/lib/companyProfilePortable';

// Shapes copied from each system's real Export JSON (keep identical across HR / WMS / TMS tests).
const HR_EXPORT = {
  schemaVersion: 1,
  sourceSystem: 'hr-pro-suite',
  exportedAt: '2026-12-08T00:00:00.000Z',
  profile: {
    displayName: 'HR Pro Suite',
    shortName: 'HR',
    productLabel: 'HR Pro Suite',
    legalName: 'บริษัท ทดสอบ จำกัด',
    nameEn: 'Test Co., Ltd.',
    taxId: '0105500000001',
    taxBranchCode: '00000',
    address: '1 ถนนทดสอบ',
    phone: '02-000-0000',
    email: 'hr@example.com',
    website: 'https://example.com',
    primaryColor: '#0284C7',
    accentColor: '#0F2942',
    logoLightUrl: '/brand/hr-pro-logo.svg',
    logoDarkUrl: '/brand/hr-pro-logo.svg',
    logoDocumentUrl: 'https://cdn.example.com/logo.png',
    signatureUrl: 'sig_123.png',
    stampUrl: 'https://cdn.example.com/stamp.png',
    bankName: 'KBANK',
    bankAccountNo: '123-4-56789-0',
    bankAccountName: 'บริษัท ทดสอบ จำกัด',
    signatoryName: 'นาย ทดสอบ',
    signatoryTitle: 'กรรมการผู้จัดการ',
    docPrefixPayslip: 'SLIP-',
    docPrefixCert: 'CERT-',
    docFooterNote: 'หมายเหตุ',
    employeeIdPrefix: 'EMP-',
  },
};

const WMS_EXPORT = {
  schema: 'nexus-org-profile-v1',
  exportedAt: '2026-12-08T00:00:00.000Z',
  brand: {
    name: 'WMS 360',
    brandingLogo: 'https://cdn.example.com/logo.png',
    documentLogo: '',
    brandingColor: '#0ea5e9',
    accentColor: '#10b981',
  },
  legal: {
    legalName: 'บริษัท ทดสอบ จำกัด',
    legalNameEn: 'Test Co., Ltd.',
    taxId: '0105500000001',
    taxBranchCode: '00001',
    address: '1 ถนนทดสอบ',
    phone: '02-000-0000',
    email: 'wms@example.com',
    website: 'https://example.com',
  },
  bank: { bankName: 'KBANK', bankAccountNo: '123-4-56789-0', bankAccountName: 'บริษัท ทดสอบ จำกัด' },
  signatory: {
    signatoryName: 'นาย ทดสอบ',
    signatoryTitle: 'กรรมการผู้จัดการ',
    signatureUrl: '',
    stampUrl: '',
    docFooterNote: 'หมายเหตุ',
  },
};

const TMS_EXPORT = {
  schema: 'nexus-company-profile/v1',
  exported_at: '2026-12-08T00:00:00.000Z',
  company_name: 'บริษัท ทดสอบ จำกัด',
  company_name_en: 'Test Co., Ltd.',
  tax_id: '0105500000001',
  branch: 'สำนักงานใหญ่',
  address: '1 ถนนทดสอบ',
  phone: '02-000-0000',
  fax: '',
  email: 'tms@example.com',
  website: 'https://example.com',
  bank_name: 'KBANK',
  bank_account_name: 'บริษัท ทดสอบ จำกัด',
  bank_account_no: '123-4-56789-0',
  logo_url: 'https://cdn.example.com/logo.png',
  contact_name: 'ฝ่ายบัญชี',
  primary_color: '#2563EB',
  accent_color: '#0EA5E9',
  signatory_name: 'นาย ทดสอบ',
  signatory_title: 'กรรมการผู้จัดการ',
  signature_url: '',
  stamp_url: '',
  doc_footer_note: 'หมายเหตุ',
  invoice_notes: 'หมายเหตุ',
  doc_prefix_invoice: 'INV-',
  doc_prefix_billing: 'BN-',
  doc_prefix_voucher: 'PV-',
};

describe('normalizePortableCompanyProfile (cross-system import)', () => {
  it.each([
    ['hr', HR_EXPORT],
    ['wms', WMS_EXPORT],
    ['tms', TMS_EXPORT],
  ] as const)('reads the legal entity, bank and signatory from a %s export', (source, file) => {
    const res = normalizePortableCompanyProfile(file, 'wms');
    expect(res?.source).toBe(source);
    expect(res?.profile).toMatchObject({
      legalName: 'บริษัท ทดสอบ จำกัด',
      legalNameEn: 'Test Co., Ltd.',
      taxId: '0105500000001',
      address: '1 ถนนทดสอบ',
      bankName: 'KBANK',
      bankAccountNo: '123-4-56789-0',
      signatoryName: 'นาย ทดสอบ',
      signatoryTitle: 'กรรมการผู้จัดการ',
      docFooterNote: 'หมายเหตุ',
    });
    expect(res?.profile.primaryColor).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('maps tax branch codes from every shape (TMS free-text branch included)', () => {
    expect(normalizePortableCompanyProfile(HR_EXPORT, 'tms')?.profile.taxBranchCode).toBe('00000');
    expect(normalizePortableCompanyProfile(WMS_EXPORT, 'tms')?.profile.taxBranchCode).toBe('00001');
    expect(normalizePortableCompanyProfile(TMS_EXPORT, 'wms')?.profile.taxBranchCode).toBe('00000');
    expect(branchLabelToCode('สาขา 00002')).toBe('00002');
    expect(branchLabelToCode('คลังบางนา')).toBeUndefined();
    expect(branchCodeToLabel('00000')).toBe('สำนักงานใหญ่');
  });

  it('drops the product display name and system-local asset paths across systems, keeps them on self-import', () => {
    const cross = normalizePortableCompanyProfile(HR_EXPORT, 'wms')!;
    expect(cross.profile.displayName).toBeUndefined();
    expect(cross.profile.logoUrl).toBeUndefined(); // '/brand/hr-pro-logo.svg' only exists on the HR domain
    expect(cross.profile.signatureUrl).toBeUndefined(); // HR asset file name
    expect(cross.profile.documentLogoUrl).toBe('https://cdn.example.com/logo.png');
    expect(cross.profile.stampUrl).toBe('https://cdn.example.com/stamp.png');
    expect(cross.skippedAssets.sort()).toEqual(['logoUrl', 'signatureUrl']);

    const self = normalizePortableCompanyProfile(WMS_EXPORT, 'wms')!;
    expect(self.profile.displayName).toBe('WMS 360');
  });

  it('rejects files with no profile fields and invalid tax ids instead of reporting success', () => {
    expect(normalizePortableCompanyProfile({ foo: 'bar' }, 'wms')).toBeNull();
    expect(normalizePortableCompanyProfile([], 'wms')).toBeNull();
    expect(() => normalizePortableCompanyProfile({ tax_id: '12345' }, 'wms')).toThrow(/13 หลัก/);
  });
});
