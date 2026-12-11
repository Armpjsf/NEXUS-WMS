'use client';

import { useState, useEffect, type CSSProperties, type ReactNode } from 'react';
import { Printer, Loader2, AlertTriangle, Landmark, ShieldCheck } from 'lucide-react';
import Barcode from 'react-barcode';

export interface DocumentIssuerSnapshot {
  legalName?: string;
  legalNameEn?: string;
  name?: string;
  taxId?: string;
  taxBranchCode?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  brandingLogo?: string;
  documentLogo?: string;
  logoUrl?: string;
  brandingColor?: string;
  accentColor?: string;
  signatoryName?: string;
  signatoryTitle?: string;
  signatureUrl?: string;
  stampUrl?: string;
  docFooterNote?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankAccountName?: string;
  issuedAt?: string;
}

interface OrgState {
  name: string;
  legalName: string;
  legalNameEn: string;
  taxId: string;
  taxBranchCode: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  brandingLogo: string;
  brandingColor: string;
  accentColor: string;
  signatoryName: string;
  signatoryTitle: string;
  signatureUrl: string;
  stampUrl: string;
  docFooterNote: string;
  bankName: string;
  bankAccountNo: string;
  bankAccountName: string;
  setupComplete: boolean;
}

interface DocumentShellProps {
  docType: string;      // ประเภทเอกสาร ไทย เช่น "ใบส่งสินค้า"
  docTypeEn: string;    // ENGLISH e.g. "DELIVERY NOTE"
  docNo: string;        // เลขที่เอกสาร
  meta?: { label: string; value: ReactNode }[]; // แถวรายละเอียดมุมขวา (วันที่/ขนส่ง ฯลฯ)
  children: ReactNode;
  printLabel?: string;
  issuedSnapshot?: DocumentIssuerSnapshot;
  /**
   * Issued document to look up in document_snapshots (CLAUDE.md §6.4). When a
   * snapshot exists it is rendered instead of the live /api/org profile.
   */
  issuedDocument?: { type: 'DELIVERY_NOTE' | 'COD_RECEIPT' | 'PURCHASE_ORDER'; id: string };
  requireLegalProfile?: boolean;
  showBankInfo?: boolean;
}

const DEFAULT_ORG_STATE: OrgState = {
  name: 'NEXUS',
  legalName: '',
  legalNameEn: '',
  taxId: '',
  taxBranchCode: '',
  address: '',
  phone: '',
  email: '',
  website: '',
  brandingLogo: '',
  brandingColor: '#0ea5e9',
  accentColor: '#10b981',
  signatoryName: '',
  signatoryTitle: '',
  signatureUrl: '',
  stampUrl: '',
  docFooterNote: '',
  bankName: '',
  bankAccountNo: '',
  bankAccountName: '',
  setupComplete: false,
};

function normalizeHex(color: string, fallback: string): string {
  const trimmed = (color || '').trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) {
    if (trimmed.length === 4) {
      return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
    }
    return trimmed;
  }
  return fallback;
}

function hexWithAlpha(hex: string, alphaHex: string): string {
  const norm = normalizeHex(hex, '#0ea5e9');
  return `${norm}${alphaHex}`;
}

export function getContrastTextColor(hex: string): string {
  const norm = normalizeHex(hex, '#0ea5e9').slice(1);
  const r = parseInt(norm.slice(0, 2), 16);
  const g = parseInt(norm.slice(2, 4), 16);
  const b = parseInt(norm.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#0f172a' : '#ffffff';
}

// Shared, system-owned document design. Pulls org branding (logo / brand & accent colors,
// signatory, stamp, bank details, footer note) and legal issuer details (or freezes issuedSnapshot).
export function DocumentShell({
  docType,
  docTypeEn,
  docNo,
  meta = [],
  children,
  printLabel = 'พิมพ์เอกสาร',
  issuedSnapshot,
  issuedDocument,
  requireLegalProfile = true,
  showBankInfo,
}: DocumentShellProps) {
  const [org, setOrg] = useState<OrgState>(DEFAULT_ORG_STATE);
  const [fetchedSnapshot, setFetchedSnapshot] = useState<DocumentIssuerSnapshot | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(!issuedSnapshot);
  const issuedType = issuedDocument?.type;
  const issuedId = issuedDocument?.id;

  useEffect(() => {
    if (issuedSnapshot) {
      setLoading(false);
      return;
    }
    let active = true;
    const loadSnapshot = (): Promise<DocumentIssuerSnapshot | undefined> =>
      issuedType && issuedId
        ? fetch(`/api/documents/issued-snapshot?type=${encodeURIComponent(issuedType)}&id=${encodeURIComponent(issuedId)}`, { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : {}))
            .then((d: { snapshot?: DocumentIssuerSnapshot }) => d.snapshot || undefined)
            .catch(() => undefined)
        : Promise.resolve(undefined);
    const loadLiveOrg = () => fetch('/api/org', { cache: 'no-store' })
      .then((r): Promise<Record<string, any>> => (r.ok ? r.json() : Promise.resolve({})))
      .then((d) => {
        if (!active) return;
        const legalName = d.legalName || '';
        const taxId = d.taxId || '';
        const address = d.address || '';
        setOrg({
          name: d.name || 'NEXUS',
          legalName,
          legalNameEn: d.legalNameEn || '',
          taxId,
          taxBranchCode: d.taxBranchCode || '',
          address,
          phone: d.phone || '',
          email: d.email || '',
          website: d.website || '',
          brandingLogo: d.documentLogo || d.brandingLogo || '',
          brandingColor: d.brandingColor || '#0ea5e9',
          accentColor: d.accentColor || '#10b981',
          signatoryName: d.signatoryName || '',
          signatoryTitle: d.signatoryTitle || '',
          signatureUrl: d.signatureUrl || '',
          stampUrl: d.stampUrl || '',
          docFooterNote: d.docFooterNote || '',
          bankName: d.bankName || '',
          bankAccountNo: d.bankAccountNo || '',
          bankAccountName: d.bankAccountName || '',
          setupComplete: d.setupComplete !== undefined ? Boolean(d.setupComplete) : Boolean(legalName && taxId && address),
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    loadSnapshot().then((frozen) => {
      if (!active) return;
      if (frozen) {
        setFetchedSnapshot(frozen);
        setLoading(false);
        return;
      }
      loadLiveOrg();
    });
    return () => { active = false; };
  }, [issuedSnapshot, issuedType, issuedId]);

  // Frozen issuer (prop or looked up). When present, live org data is never mixed in.
  const snap = issuedSnapshot || fetchedSnapshot;

  if (loading && !snap) {
    return <DocLoading />;
  }

  const effectiveLegalName = snap?.legalName || org.legalName;
  const effectiveLegalNameEn = snap?.legalNameEn || org.legalNameEn;
  const effectiveName = snap?.name || org.name;
  const effectiveTaxId = snap?.taxId || org.taxId;
  const effectiveBranchCode = snap?.taxBranchCode || org.taxBranchCode;
  const effectiveAddress = snap?.address || org.address;
  const effectivePhone = snap?.phone || org.phone;
  const effectiveEmail = snap?.email || org.email;
  const effectiveWebsite = snap?.website || org.website;
  const effectiveLogo = snap?.documentLogo || snap?.brandingLogo || snap?.logoUrl || org.brandingLogo;
  const brandColor = normalizeHex(snap?.brandingColor || org.brandingColor || '#0ea5e9', '#0ea5e9');
  const accentColor = normalizeHex(snap?.accentColor || org.accentColor || '#10b981', '#10b981');
  const brandContrast = getContrastTextColor(brandColor);

  const effectiveSignatoryName = snap?.signatoryName || org.signatoryName;
  const effectiveSignatoryTitle = snap?.signatoryTitle || org.signatoryTitle;
  const effectiveSignatureUrl = snap?.signatureUrl || org.signatureUrl;
  const effectiveStampUrl = snap?.stampUrl || org.stampUrl;
  const effectiveFooterNote = snap?.docFooterNote || org.docFooterNote;
  const effectiveBankName = snap?.bankName || org.bankName;
  const effectiveBankAccountNo = snap?.bankAccountNo || org.bankAccountNo;
  const effectiveBankAccountName = snap?.bankAccountName || org.bankAccountName;

  // Ignore legacy "WMS 360" fallback if present.
  const rawBrand = effectiveLegalName || effectiveName || 'NEXUS';
  const brand = !/wms\s*360/i.test(rawBrand) ? rawBrand : 'NEXUS';

  const isSetupMissing = !snap && requireLegalProfile && !org.setupComplete;

  const isFinancialDoc =
    showBankInfo !== undefined
      ? showBankInfo
      : /(invoice|billing|proforma|cod|remittance|purchase\s*order|ใบแจ้งหนี้|ใบสำคัญรับเงิน|ใบสั่งซื้อ)/i.test(
          `${docType} ${docTypeEn}`
        );

  const hasBankInfo = isFinancialDoc && Boolean(effectiveBankName || effectiveBankAccountNo || effectiveBankAccountName);
  const hasSignatory = Boolean(effectiveSignatoryName || effectiveSignatoryTitle || effectiveSignatureUrl || effectiveStampUrl);

  const docDate = snap?.issuedAt ? new Date(snap.issuedAt) : new Date();
  const docDateFormatted = docDate.toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const cssVars = {
    '--doc-brand': brandColor,
    '--doc-brand-soft': hexWithAlpha(brandColor, '14'),
    '--doc-brand-border': hexWithAlpha(brandColor, '40'),
    '--doc-brand-contrast': brandContrast,
    '--doc-accent': accentColor,
    '--doc-accent-soft': hexWithAlpha(accentColor, '14'),
    '--doc-accent-border': hexWithAlpha(accentColor, '40'),
  } as CSSProperties;

  return (
    <div
      className="doc-shell min-h-screen bg-slate-100 print:bg-white py-8 px-4 print:py-0 print:px-0"
      style={cssVars}
    >
      <style jsx global>{`
        .doc-shell .doc-table,
        .doc-shell .doc-content table {
          width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          border: 1px solid #e2e8f0;
          border-radius: 0.75rem;
          overflow: hidden;
        }
        .doc-shell .doc-table thead tr,
        .doc-shell .doc-content table thead tr {
          background-color: #0f172a !important;
          color: #ffffff !important;
        }
        .doc-shell .doc-table thead th,
        .doc-shell .doc-content table thead th {
          color: #ffffff !important;
          font-weight: 700;
          font-size: 0.6875rem;
          letter-spacing: 0.04em;
          text-transform: uppercase;
          padding: 0.625rem 0.75rem;
          border-bottom: 2px solid var(--doc-brand, #0ea5e9) !important;
          background-color: transparent !important;
        }
        .doc-shell .doc-table tbody tr,
        .doc-shell .doc-content table tbody tr {
          background-color: #ffffff;
        }
        .doc-shell .doc-table tbody tr:nth-child(even),
        .doc-shell .doc-content table tbody tr:nth-child(even) {
          background-color: #f8fafc !important;
        }
        .doc-shell .doc-table tbody td,
        .doc-shell .doc-content table tbody td {
          padding: 0.625rem 0.75rem;
          border-bottom: 1px solid #e2e8f0;
          font-variant-numeric: tabular-nums;
        }
        .doc-shell .doc-table tbody tr:last-child td,
        .doc-shell .doc-content table tbody tr:last-child td {
          border-bottom: none;
        }
        .doc-shell .doc-table tfoot tr,
        .doc-shell .doc-content table tfoot tr {
          background-color: #f1f5f9 !important;
          font-weight: 800;
        }
        .doc-shell .doc-table tfoot td,
        .doc-shell .doc-content table tfoot td {
          padding: 0.6875rem 0.75rem;
          border-top: 2px solid #cbd5e1;
          font-variant-numeric: tabular-nums;
        }

        @media print {
          .no-print {
            display: none !important;
          }
          @page {
            margin: 11mm 12mm;
            size: A4;
          }
          html,
          body {
            background: #ffffff !important;
            color: #0f172a !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .doc-shell,
          .doc-shell * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .doc-paper {
            box-shadow: none !important;
            border-radius: 0 !important;
            border: none !important;
            max-width: 100% !important;
          }
          .doc-shell tr,
          .doc-avoid-break {
            break-inside: avoid;
            page-break-inside: avoid;
          }
        }
      `}</style>

      {isSetupMissing && (
        <div
          data-testid="setup-required-banner"
          className="max-w-[820px] mx-auto mb-4 p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex items-start gap-3 no-print"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-sm font-semibold">
            กรุณาตั้งค่าข้อมูลนิติบุคคล (ชื่อจดทะเบียน, เลขประจำตัวผู้เสียภาษี, ที่อยู่) ในหน้าตั้งค่าองค์กรก่อนพิมพ์เอกสารทางการ
          </div>
        </div>
      )}

      <div className="max-w-[820px] mx-auto mb-4 flex justify-end no-print">
        <button
          onClick={() => window.print()}
          disabled={isSetupMissing}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold shadow-lg active:scale-95 transition-transform disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          style={{
            background: `linear-gradient(135deg, ${brandColor}, ${accentColor})`,
            color: brandContrast,
          }}
        >
          <Printer className="w-5 h-5" /> {printLabel}
        </button>
      </div>

      <div className="doc-paper max-w-[820px] mx-auto bg-white rounded-2xl border border-slate-200/90 print:border-none print:rounded-none shadow-xl print:shadow-none overflow-hidden text-slate-800">
        {/* Top Brand Ribbon (6px) */}
        <div
          className="h-[6px] w-full"
          style={{ background: `linear-gradient(90deg, ${brandColor}, ${accentColor})` }}
        />

        <div className="p-8 sm:p-10 print:p-6">
          {/* Split Header */}
          <div className="flex flex-col sm:flex-row justify-between items-start gap-6 pb-6 mb-6 border-b border-slate-200">
            {/* Left: Framed Logo + Legal Entity Info */}
            <div className="flex items-start gap-4 min-w-0 flex-1">
              <div
                className="w-16 h-16 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs grid place-items-center shrink-0 overflow-hidden font-black text-xl"
                style={
                  effectiveLogo
                    ? { backgroundColor: '#ffffff' }
                    : {
                        background: `linear-gradient(135deg, ${brandColor}, ${accentColor})`,
                        color: brandContrast,
                        borderColor: 'transparent',
                      }
                }
              >
                {effectiveLogo ? (
                  <img src={effectiveLogo} alt={brand} className="w-full h-full object-contain" />
                ) : (
                  (brand || 'N').trim().charAt(0).toUpperCase()
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <div className="text-lg sm:text-xl font-black tracking-tight text-slate-900 leading-snug">
                  {brand}
                </div>
                <div
                  className="text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{ color: brandColor }}
                >
                  {effectiveLegalNameEn || 'Warehouse Management'}
                </div>
                {effectiveAddress && (
                  <div className="text-xs text-slate-600 leading-relaxed">{effectiveAddress}</div>
                )}
                {(effectiveTaxId || effectivePhone || effectiveEmail || effectiveWebsite) && (
                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                    {effectiveTaxId && (
                      <span>
                        เลขประจำตัวผู้เสียภาษี: <strong className="text-slate-700 font-mono">{effectiveTaxId}</strong>
                        {effectiveBranchCode ? ` (สาขา ${effectiveBranchCode})` : ''}
                      </span>
                    )}
                    {effectiveTaxId && (effectivePhone || effectiveEmail || effectiveWebsite) && (
                      <span className="text-slate-300">·</span>
                    )}
                    {effectivePhone && <span>โทร: {effectivePhone}</span>}
                    {effectiveEmail && (
                      <>
                        {effectivePhone && <span className="text-slate-300">·</span>}
                        <span>{effectiveEmail}</span>
                      </>
                    )}
                    {effectiveWebsite && (
                      <>
                        {(effectivePhone || effectiveEmail) && <span className="text-slate-300">·</span>}
                        <span>{effectiveWebsite}</span>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Tinted Pill Document Title Badge + Doc No + Date + Barcode */}
            <div className="text-right shrink-0 flex flex-col items-end self-stretch sm:self-auto">
              <div
                className="inline-flex flex-col items-end px-4 py-2 rounded-2xl"
                style={{
                  backgroundColor: hexWithAlpha(brandColor, '14'),
                  border: `1px solid ${hexWithAlpha(brandColor, '45')}`,
                }}
              >
                <div className="text-lg sm:text-xl font-black tracking-tight leading-tight text-slate-900">
                  {docType}
                </div>
                <div
                  className="text-[10px] font-extrabold uppercase tracking-[0.18em] mt-0.5"
                  style={{ color: brandColor }}
                >
                  {docTypeEn}
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-end gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  เลขที่เอกสาร
                </span>
                <span
                  className="inline-block rounded-lg px-3 py-1 font-mono font-bold text-xs tabular-nums shadow-xs"
                  style={{
                    backgroundColor: brandColor,
                    color: brandContrast,
                  }}
                >
                  {docNo}
                </span>
              </div>

              <div className="mt-1 text-[11px] font-medium text-slate-500 tabular-nums">
                วันที่เอกสาร: <span className="font-semibold text-slate-700">{docDateFormatted}</span>
              </div>

              {docNo && (
                <div className="mt-2 px-2 py-1 rounded-lg bg-white border border-slate-200/80 inline-flex justify-end">
                  <Barcode
                    value={String(docNo)}
                    format="CODE128"
                    height={32}
                    width={1.25}
                    fontSize={10}
                    margin={0}
                    displayValue={false}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Meta row */}
          {meta.length > 0 && (
            <div
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-6 gap-y-2.5 mb-7 p-3.5 rounded-xl bg-slate-50/90 border border-slate-200/80 text-xs"
              style={{ borderLeftWidth: '4px', borderLeftColor: brandColor }}
            >
              {meta.map((m, i) => (
                <div key={i} className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {m.label}
                  </div>
                  <div className="font-bold text-slate-800 mt-0.5 tabular-nums break-words">
                    {m.value || '-'}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Document Body */}
          <div className="doc-content">{children}</div>

          {/* Branded Footer: Bank Info + Authorized Signatory / Stamp + Footer Note */}
          {(hasBankInfo || hasSignatory || effectiveFooterNote) && (
            <div className="doc-avoid-break mt-8 pt-6 border-t border-slate-200 space-y-4">
              {(hasBankInfo || hasSignatory) && (
                <div
                  className={`grid gap-4 ${
                    hasBankInfo && hasSignatory ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {hasBankInfo && (
                    <div
                      className="rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 text-xs space-y-1"
                      style={{ borderLeftWidth: '4px', borderLeftColor: accentColor }}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                        <Landmark className="w-3.5 h-3.5" style={{ color: accentColor }} />
                        <span>ข้อมูลบัญชีธนาคาร (Bank Transfer Details)</span>
                      </div>
                      {effectiveBankName && (
                        <div className="text-slate-700 font-semibold">
                          ธนาคาร: <span className="text-slate-900">{effectiveBankName}</span>
                        </div>
                      )}
                      {effectiveBankAccountNo && (
                        <div className="text-slate-700">
                          เลขที่บัญชี:{' '}
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {effectiveBankAccountNo}
                          </span>
                        </div>
                      )}
                      {effectiveBankAccountName && (
                        <div className="text-slate-600">
                          ชื่อบัญชี: <span className="font-semibold text-slate-800">{effectiveBankAccountName}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {hasSignatory && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs flex items-center justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                          <ShieldCheck className="w-3.5 h-3.5" style={{ color: brandColor }} />
                          <span>ผู้มีอำนาจลงนาม (Authorized Signatory)</span>
                        </div>
                        {effectiveSignatureUrl && (
                          <div className="pt-1">
                            <img
                              src={effectiveSignatureUrl}
                              alt={effectiveSignatoryName || 'ลายเซ็นผู้มีอำนาจ'}
                              className="max-h-12 object-contain"
                            />
                          </div>
                        )}
                        <div className="font-bold text-slate-900 pt-0.5">
                          {effectiveSignatoryName || '........................................'}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {effectiveSignatoryTitle || 'ผู้มีอำนาจลงนาม'}
                        </div>
                      </div>
                      {effectiveStampUrl && (
                        <div className="shrink-0">
                          <img
                            src={effectiveStampUrl}
                            alt="ตราประทับบริษัท"
                            className="h-16 w-16 object-contain opacity-90"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {effectiveFooterNote && (
                <div
                  className="rounded-xl px-4 py-2.5 text-[11px] text-slate-600 leading-relaxed"
                  style={{
                    backgroundColor: hexWithAlpha(brandColor, '0B'),
                    border: `1px solid ${hexWithAlpha(brandColor, '2E')}`,
                  }}
                >
                  {effectiveFooterNote}
                </div>
              )}
            </div>
          )}

          {/* System Metadata Bar */}
          <div className="mt-8 pt-4 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
            <div className="flex items-center gap-2">
              <span
                className="inline-block w-2 h-2 rounded-full"
                style={{ background: `linear-gradient(135deg, ${brandColor}, ${accentColor})` }}
              />
              <span>
                เอกสารสร้างจากระบบ <strong className="text-slate-600 font-semibold">{brand}</strong> · {docNo}
              </span>
            </div>
            <div>วันที่พิมพ์: {docDateFormatted}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DocLoading() {
  return (
    <div className="min-h-screen grid place-items-center text-slate-400">
      <Loader2 className="w-8 h-8 animate-spin" />
    </div>
  );
}
