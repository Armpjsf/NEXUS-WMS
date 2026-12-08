'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import {
  Building2,
  ArrowLeft,
  Upload,
  Loader2,
  Save,
  Palette,
  FileText,
  Landmark,
  Download,
  FileUp,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { errorMessage } from '@/lib/errors';
import { LineOaSettingsCard } from '@/components/admin/LineOaSettingsCard';

const PLANS = ['FREE', 'PRO', 'ENTERPRISE'];
const BRAND_SWATCHES = ['#0ea5e9', '#6366f1', '#0d9488', '#e11d48', '#d97706', '#0f172a'];
const ACCENT_SWATCHES = ['#10b981', '#0ea5e9', '#8b5cf6', '#f59e0b', '#f43f5e', '#334155'];

interface OrgFormState {
  name: string;
  slug: string;
  plan: string;
  brandingLogo: string;
  documentLogo: string;
  brandingColor: string;
  accentColor: string;
  legalName: string;
  legalNameEn: string;
  taxId: string;
  taxBranchCode: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  bankName: string;
  bankAccountNo: string;
  bankAccountName: string;
  signatoryName: string;
  signatoryTitle: string;
  signatureUrl: string;
  stampUrl: string;
  docFooterNote: string;
}

const INITIAL_FORM: OrgFormState = {
  name: '',
  slug: '',
  plan: 'FREE',
  brandingLogo: '',
  documentLogo: '',
  brandingColor: '#0ea5e9',
  accentColor: '#10b981',
  legalName: '',
  legalNameEn: '',
  taxId: '',
  taxBranchCode: '',
  address: '',
  phone: '',
  email: '',
  website: '',
  bankName: '',
  bankAccountNo: '',
  bankAccountName: '',
  signatoryName: '',
  signatoryTitle: '',
  signatureUrl: '',
  stampUrl: '',
  docFooterNote: '',
};

type UploadTarget = 'brandingLogo' | 'documentLogo' | 'signatureUrl' | 'stampUrl';

function pickStr(obj: Record<string, any> | undefined, ...keys: string[]): string | undefined {
  if (!obj) return undefined;
  for (const k of keys) {
    if (typeof obj[k] === 'string') return obj[k];
  }
  return undefined;
}

export default function OrganizationPage() {
  const [form, setForm] = useState<OrgFormState>(INITIAL_FORM);
  const [canEditPlan, setCanEditPlan] = useState(false);
  const [planUsage, setPlanUsage] = useState<{ limits: Record<string, number>; usage: Record<string, number> } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<UploadTarget | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetch('/api/org?usage=1', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (d.planUsage) setPlanUsage(d.planUsage);
        setCanEditPlan(!!d.canEditPlan);
        setForm({
          name: d.name || '',
          slug: d.slug || '',
          plan: d.plan || 'FREE',
          brandingLogo: d.brandingLogo || '',
          documentLogo: d.documentLogo || '',
          brandingColor: d.brandingColor || '#0ea5e9',
          accentColor: d.accentColor || '#10b981',
          legalName: d.legalName || '',
          legalNameEn: d.legalNameEn || '',
          taxId: d.taxId || '',
          taxBranchCode: d.taxBranchCode || '',
          address: d.address || '',
          phone: d.phone || '',
          email: d.email || '',
          website: d.website || '',
          bankName: d.bankName || '',
          bankAccountNo: d.bankAccountNo || '',
          bankAccountName: d.bankAccountName || '',
          signatoryName: d.signatoryName || '',
          signatoryTitle: d.signatoryTitle || '',
          signatureUrl: d.signatureUrl || '',
          stampUrl: d.stampUrl || '',
          docFooterNote: d.docFooterNote || '',
        });
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const setField = <K extends keyof OrgFormState>(key: K, value: OrgFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const uploadImage = async (target: UploadTarget, prefix: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingField(target);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('bucket', 'product-images');
      fd.append('prefix', prefix);
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'อัปโหลดไม่สำเร็จ');
      setField(target, json.url);
      toast.success('อัปโหลดรูปภาพแล้ว');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploadingField(null);
      e.target.value = '';
    }
  };

  const save = async () => {
    const cleanTaxId = form.taxId.trim();
    if (cleanTaxId && !/^\d{13}$/.test(cleanTaxId)) {
      toast.error('เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/org', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          brandingLogo: form.brandingLogo,
          documentLogo: form.documentLogo,
          brandingColor: form.brandingColor,
          accentColor: form.accentColor,
          legalName: form.legalName,
          legalNameEn: form.legalNameEn,
          taxId: cleanTaxId,
          taxBranchCode: form.taxBranchCode,
          address: form.address,
          phone: form.phone,
          email: form.email,
          website: form.website,
          bankName: form.bankName,
          bankAccountNo: form.bankAccountNo,
          bankAccountName: form.bankAccountName,
          signatoryName: form.signatoryName,
          signatoryTitle: form.signatoryTitle,
          signatureUrl: form.signatureUrl,
          stampUrl: form.stampUrl,
          docFooterNote: form.docFooterNote,
          ...(canEditPlan ? { plan: form.plan } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'บันทึกไม่สำเร็จ');
      toast.success('บันทึกการตั้งค่าองค์กรแล้ว');
      window.dispatchEvent(new Event('org-updated'));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const exportJson = () => {
    const payload = {
      schema: 'nexus-org-profile-v1',
      exportedAt: new Date().toISOString(),
      brand: {
        name: form.name,
        brandingLogo: form.brandingLogo,
        documentLogo: form.documentLogo,
        brandingColor: form.brandingColor,
        accentColor: form.accentColor,
      },
      legal: {
        legalName: form.legalName,
        legalNameEn: form.legalNameEn,
        taxId: form.taxId,
        taxBranchCode: form.taxBranchCode,
        address: form.address,
        phone: form.phone,
        email: form.email,
        website: form.website,
      },
      bank: {
        bankName: form.bankName,
        bankAccountNo: form.bankAccountNo,
        bankAccountName: form.bankAccountName,
      },
      signatory: {
        signatoryName: form.signatoryName,
        signatoryTitle: form.signatoryTitle,
        signatureUrl: form.signatureUrl,
        stampUrl: form.stampUrl,
        docFooterNote: form.docFooterNote,
      },
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `org-profile-${form.slug || 'nexus'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('ส่งออกข้อมูลองค์กร JSON แล้ว');
  };

  const importJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const raw = JSON.parse(text) as Record<string, any>;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('โครงสร้างไฟล์ JSON ไม่ถูกต้อง');
      }

      const brand = (raw.brand && typeof raw.brand === 'object' ? raw.brand : raw) as Record<string, any>;
      const legal = (raw.legal && typeof raw.legal === 'object' ? raw.legal : raw) as Record<string, any>;
      const bank = (raw.bank && typeof raw.bank === 'object' ? raw.bank : raw) as Record<string, any>;
      const signatory = (raw.signatory && typeof raw.signatory === 'object' ? raw.signatory : raw) as Record<string, any>;

      const importedTaxId = pickStr(legal, 'taxId', 'tax_id');
      if (importedTaxId && importedTaxId.trim() !== '' && !/^\d{13}$/.test(importedTaxId.trim())) {
        throw new Error('เลขประจำตัวผู้เสียภาษีในไฟล์ JSON ต้องเป็นตัวเลข 13 หลัก');
      }

      setForm((prev) => ({
        ...prev,
        name: pickStr(brand, 'name', 'orgName', 'org_name') ?? prev.name,
        brandingLogo: pickStr(brand, 'brandingLogo', 'branding_logo', 'logoUrl', 'logo_url') ?? prev.brandingLogo,
        documentLogo: pickStr(brand, 'documentLogo', 'document_logo') ?? prev.documentLogo,
        brandingColor: pickStr(brand, 'brandingColor', 'branding_color', 'primaryColor', 'primary_color') ?? prev.brandingColor,
        accentColor: pickStr(brand, 'accentColor', 'accent_color') ?? prev.accentColor,
        legalName: pickStr(legal, 'legalName', 'legal_name', 'company_name', 'companyName') ?? prev.legalName,
        legalNameEn: pickStr(legal, 'legalNameEn', 'legal_name_en', 'company_name_en', 'nameEn') ?? prev.legalNameEn,
        taxId: importedTaxId ?? prev.taxId,
        taxBranchCode: pickStr(legal, 'taxBranchCode', 'tax_branch_code', 'branchCode', 'branch_code') ?? prev.taxBranchCode,
        address: pickStr(legal, 'address') ?? prev.address,
        phone: pickStr(legal, 'phone') ?? prev.phone,
        email: pickStr(legal, 'email') ?? prev.email,
        website: pickStr(legal, 'website') ?? prev.website,
        bankName: pickStr(bank, 'bankName', 'bank_name') ?? prev.bankName,
        bankAccountNo: pickStr(bank, 'bankAccountNo', 'bank_account_no') ?? prev.bankAccountNo,
        bankAccountName: pickStr(bank, 'bankAccountName', 'bank_account_name') ?? prev.bankAccountName,
        signatoryName: pickStr(signatory, 'signatoryName', 'signatory_name') ?? prev.signatoryName,
        signatoryTitle: pickStr(signatory, 'signatoryTitle', 'signatory_title') ?? prev.signatoryTitle,
        signatureUrl: pickStr(signatory, 'signatureUrl', 'signature_url') ?? prev.signatureUrl,
        stampUrl: pickStr(signatory, 'stampUrl', 'stamp_url') ?? prev.stampUrl,
        docFooterNote: pickStr(signatory, 'docFooterNote', 'doc_footer_note') ?? prev.docFooterNote,
      }));
      toast.success('นำเข้าข้อมูล JSON แล้ว — ตรวจสอบและกด "บันทึก" เพื่ออัปเดต');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      e.target.value = '';
    }
  };

  if (loading) {
    return (
      <div className="theme-nexus-hybrid min-h-screen grid place-items-center text-slate-500">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  const legalReady = Boolean(form.legalName.trim() && form.taxId.trim() && form.address.trim());

  return (
    <div className="theme-nexus-hybrid min-h-screen px-4 py-6 pb-24 sm:px-6 lg:p-8 relative text-slate-900">
      <div className="max-w-[840px] mx-auto space-y-6">
        <Link
          href="/admin"
          className="inline-flex items-center gap-2 rounded-full bg-white/80 hover:bg-white border border-white/90 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 shadow-xs transition-all group w-fit"
        >
          <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform" /> ตั้งค่า
        </Link>

        <div className="pt-1 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-800 bg-white/65 backdrop-blur-md border border-white/80 px-2.5 py-0.5 rounded-full shadow-xs">
                <Building2 className="w-3 h-3 text-sky-600" />
                Organization &amp; White-Label Profile
              </span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-3">
              <span
                className="grid place-items-center w-10 h-10 rounded-2xl text-white shadow-sm shrink-0"
                style={{ background: form.brandingColor }}
              >
                <Building2 className="w-5 h-5" />
              </span>
              ข้อมูลบริษัท แบรนด์ และเอกสาร
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              ตั้งค่าแบรนด์ นิติบุคคล บัญชีธนาคาร และผู้ลงนามที่ใช้ร่วมกันทั้งระบบและเอกสารทางการ
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={importJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/85 hover:bg-white border border-slate-200/90 text-xs font-semibold text-slate-700 shadow-xs transition-colors"
            >
              <FileUp className="w-3.5 h-3.5 text-sky-600" /> Import JSON
            </button>
            <button
              type="button"
              onClick={exportJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white/85 hover:bg-white border border-slate-200/90 text-xs font-semibold text-slate-700 shadow-xs transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" /> Export JSON
            </button>
          </div>
        </div>

        {/* Legal Profile Readiness Status */}
        <div
          className={`rounded-2xl border px-4 py-3 flex items-center gap-3 text-xs font-medium ${
            legalReady
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-900'
              : 'bg-amber-500/12 border-amber-500/30 text-amber-900'
          }`}
        >
          {legalReady ? (
            <>
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>ข้อมูลนิติบุคคลครบถ้วน พร้อมสำหรับออกเอกสารทางการ (ใบส่งสินค้า, GRN, ใบรับรอง QC)</span>
            </>
          ) : (
            <>
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>กรุณากรอก ชื่อนิติบุคคล เลขผู้เสียภาษี 13 หลัก และที่อยู่จดทะเบียน เพื่อเปิดใช้งานการพิมพ์เอกสารทางการ</span>
            </>
          )}
        </div>

        {/* 1. Brand Identity */}
        <div className="nx-glass-card p-6 space-y-6">
          <div className="flex items-center gap-2 border-b border-slate-200/70 pb-3">
            <Palette className="w-4 h-4 text-sky-600" />
            <h2 className="text-base font-bold text-slate-900">1. Brand Identity (ตัวตนแบรนด์และสีธีม)</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Main Logo */}
            <div className="flex items-center gap-4 md:col-span-2">
              <div className="w-20 h-20 rounded-2xl bg-white/90 border border-slate-200/80 grid place-items-center overflow-hidden shrink-0">
                {form.brandingLogo ? (
                  <img src={form.brandingLogo} alt="brand logo" className="w-full h-full object-contain" />
                ) : (
                  <Building2 className="w-8 h-8 text-slate-300" />
                )}
              </div>
              <div className="flex-1 space-y-2">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block">ชื่อองค์กร (Display Name)</label>
                <input
                  value={form.name}
                  onChange={(e) => setField('name', e.target.value)}
                  placeholder="เช่น NEXUS Logistics"
                  className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-4 py-2.5 font-bold text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border font-semibold text-xs cursor-pointer transition-colors ${
                      uploadingField === 'brandingLogo'
                        ? 'bg-slate-100 text-slate-400 border-slate-200'
                        : 'bg-white text-slate-700 border-slate-200/80 hover:bg-slate-50 shadow-xs'
                    }`}
                  >
                    {uploadingField === 'brandingLogo' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    {uploadingField === 'brandingLogo' ? 'กำลังอัปโหลด...' : 'อัปโหลดโลโก้หลัก'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => uploadImage('brandingLogo', 'org-logo', e)}
                      disabled={uploadingField !== null}
                      className="hidden"
                    />
                  </label>
                  <input
                    value={form.brandingLogo}
                    onChange={(e) => setField('brandingLogo', e.target.value)}
                    placeholder="หรือวาง URL โลโก้หลัก"
                    className="flex-1 min-w-[180px] bg-white/80 border border-slate-200/80 rounded-xl px-3 py-1.5 text-xs font-mono text-slate-700 outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>

            {/* Document Logo */}
            <div className="md:col-span-2 flex items-center gap-4 p-3.5 rounded-2xl bg-slate-50/70 border border-slate-200/70">
              <div className="w-14 h-14 rounded-xl bg-white border border-slate-200/80 grid place-items-center overflow-hidden shrink-0">
                {form.documentLogo ? (
                  <img src={form.documentLogo} alt="document logo" className="w-full h-full object-contain" />
                ) : (
                  <FileText className="w-6 h-6 text-slate-300" />
                )}
              </div>
              <div className="flex-1 space-y-1.5">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block">
                  โลโก้หัวเอกสาร (Document Logo — ไม่บังคับ ใช้โลโก้หลักแทนได้)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border font-semibold text-xs cursor-pointer transition-colors ${
                      uploadingField === 'documentLogo'
                        ? 'bg-slate-100 text-slate-400 border-slate-200'
                        : 'bg-white text-slate-700 border-slate-200/80 hover:bg-slate-50 shadow-xs'
                    }`}
                  >
                    {uploadingField === 'documentLogo' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    อัปโหลดโลโก้เอกสาร
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => uploadImage('documentLogo', 'org-doc-logo', e)}
                      disabled={uploadingField !== null}
                      className="hidden"
                    />
                  </label>
                  <input
                    value={form.documentLogo}
                    onChange={(e) => setField('documentLogo', e.target.value)}
                    placeholder="URL โลโก้เฉพาะหัวเอกสาร (ถ้ามี)"
                    className="flex-1 min-w-[180px] bg-white border border-slate-200/80 rounded-xl px-3 py-1.5 text-xs font-mono text-slate-700 outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
            </div>

            {/* Primary Brand Color (6 preset swatches) */}
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-2 block">
                สีแบรนด์หลัก (Primary Color)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {BRAND_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setField('brandingColor', c)}
                    className={`w-8 h-8 rounded-full transition-transform ${
                      form.brandingColor === c ? 'ring-2 ring-offset-2 ring-slate-900 scale-110' : ''
                    }`}
                    style={{ background: c }}
                    aria-label={c}
                  />
                ))}
                <input
                  type="color"
                  value={form.brandingColor || '#0ea5e9'}
                  onChange={(e) => setField('brandingColor', e.target.value)}
                  className="w-8 h-8 rounded-full border border-slate-200/80 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-600 ml-1">{form.brandingColor}</span>
              </div>
            </div>

            {/* Accent Color */}
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-2 block">
                สีรอง / เน้น (Accent Color)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {ACCENT_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setField('accentColor', c)}
                    className={`w-8 h-8 rounded-full transition-transform ${
                      form.accentColor === c ? 'ring-2 ring-offset-2 ring-slate-900 scale-110' : ''
                    }`}
                    style={{ background: c }}
                    aria-label={c}
                  />
                ))}
                <input
                  type="color"
                  value={form.accentColor || '#10b981'}
                  onChange={(e) => setField('accentColor', e.target.value)}
                  className="w-8 h-8 rounded-full border border-slate-200/80 cursor-pointer"
                />
                <span className="text-xs font-mono text-slate-600 ml-1">{form.accentColor}</span>
              </div>
            </div>
          </div>

          {/* Plan */}
          <div className="pt-2 border-t border-slate-200/70">
            <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-2">แพ็กเกจ</label>
            <div className="flex gap-2">
              {PLANS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => canEditPlan && setField('plan', p)}
                  disabled={!canEditPlan && form.plan !== p}
                  className={`px-4 py-2 rounded-full font-semibold text-xs border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    form.plan === p
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200/80 hover:bg-slate-50'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            {!canEditPlan && (
              <p className="text-xs text-slate-500 mt-2">
                เปลี่ยนแพ็กเกจได้เฉพาะผู้ดูแลแพลตฟอร์ม — ติดต่อผู้ให้บริการเพื่ออัปเกรด
              </p>
            )}
            {planUsage && (
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {([
                  ['products', 'สินค้า (SKU)'],
                  ['users', 'ผู้ใช้'],
                  ['branches', 'สาขา'],
                ] as const).map(([key, label]) => {
                  const used = planUsage.usage[key] || 0;
                  const limit = planUsage.limits[key];
                  const unlimited = limit < 0;
                  const pct = unlimited ? 0 : Math.min(100, Math.round((used / Math.max(1, limit)) * 100));
                  return (
                    <div key={key} className="rounded-2xl border border-slate-200/80 bg-white/75 p-3.5">
                      <div className="text-[11px] font-bold text-slate-500">{label}</div>
                      <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                        {used.toLocaleString()}{' '}
                        <span className="text-slate-500 font-medium">
                          / {unlimited ? 'ไม่จำกัด' : limit.toLocaleString()}
                        </span>
                      </div>
                      {!unlimited && (
                        <div className="mt-2 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              pct >= 90 ? 'bg-rose-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 2. Legal Entity */}
        <div className="nx-glass-card p-6 space-y-5">
          <div className="flex items-center gap-2 border-b border-slate-200/70 pb-3">
            <FileText className="w-4 h-4 text-emerald-600" />
            <h2 className="text-base font-bold text-slate-900">2. Legal Entity (ข้อมูลนิติบุคคลและช่องทางติดต่อ)</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                ชื่อนิติบุคคล (ภาษาไทย) *
              </label>
              <input
                value={form.legalName}
                onChange={(e) => setField('legalName', e.target.value)}
                placeholder="บริษัท ... จำกัด"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                ชื่อนิติบุคคล (ภาษาอังกฤษ)
              </label>
              <input
                value={form.legalNameEn}
                onChange={(e) => setField('legalNameEn', e.target.value)}
                placeholder="Company Name Co., Ltd."
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                เลขประจำตัวผู้เสียภาษี (13 หลัก) *
              </label>
              <input
                value={form.taxId}
                onChange={(e) => setField('taxId', e.target.value.replace(/\D/g, '').slice(0, 13))}
                placeholder="01055XXXXXXXX"
                maxLength={13}
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm font-mono font-semibold text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                รหัสสาขา (Tax Branch Code)
              </label>
              <input
                value={form.taxBranchCode}
                onChange={(e) => setField('taxBranchCode', e.target.value)}
                placeholder="00000 (สำนักงานใหญ่)"
                maxLength={10}
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                ที่อยู่จดทะเบียน (สำหรับหัวเอกสาร) *
              </label>
              <textarea
                rows={2}
                value={form.address}
                onChange={(e) => setField('address', e.target.value)}
                placeholder="เลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                เบอร์โทรศัพท์
              </label>
              <input
                value={form.phone}
                onChange={(e) => setField('phone', e.target.value)}
                placeholder="02-XXX-XXXX"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                อีเมลองค์กร
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setField('email', e.target.value)}
                placeholder="contact@company.com"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                เว็บไซต์
              </label>
              <input
                value={form.website}
                onChange={(e) => setField('website', e.target.value)}
                placeholder="https://www.company.com"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* 3. Bank & Signatory */}
        <div className="nx-glass-card p-6 space-y-5">
          <div className="flex items-center gap-2 border-b border-slate-200/70 pb-3">
            <Landmark className="w-4 h-4 text-amber-600" />
            <h2 className="text-base font-bold text-slate-900">3. Bank &amp; Signatory (บัญชีธนาคาร ผู้ลงนาม และเอกสาร)</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                ธนาคาร
              </label>
              <input
                value={form.bankName}
                onChange={(e) => setField('bankName', e.target.value)}
                placeholder="เช่น กสิกรไทย / KBANK"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                เลขที่บัญชี
              </label>
              <input
                value={form.bankAccountNo}
                onChange={(e) => setField('bankAccountNo', e.target.value)}
                placeholder="XXX-X-XXXXX-X"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                ชื่อบัญชี
              </label>
              <input
                value={form.bankAccountName}
                onChange={(e) => setField('bankAccountName', e.target.value)}
                placeholder="ชื่อบัญชีนิติบุคคล"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm pt-2 border-t border-slate-200/70">
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                ชื่อผู้ลงนาม (Signatory Name)
              </label>
              <input
                value={form.signatoryName}
                onChange={(e) => setField('signatoryName', e.target.value)}
                placeholder="ชื่อ-นามสกุล ผู้มีอำนาจลงนาม"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                ตำแหน่งผู้ลงนาม (Signatory Title)
              </label>
              <input
                value={form.signatoryTitle}
                onChange={(e) => setField('signatoryTitle', e.target.value)}
                placeholder="เช่น กรรมการผู้จัดการ / Warehouse Manager"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            {/* Signature Image */}
            <div className="p-3.5 rounded-2xl bg-slate-50/70 border border-slate-200/70 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">URL ลายเซ็นดิจิทัล</label>
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border font-semibold text-[11px] cursor-pointer transition-colors ${
                    uploadingField === 'signatureUrl'
                      ? 'bg-slate-100 text-slate-400 border-slate-200'
                      : 'bg-white text-slate-700 border-slate-200/80 hover:bg-slate-50'
                  }`}
                >
                  {uploadingField === 'signatureUrl' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                  อัปโหลด
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => uploadImage('signatureUrl', 'org-signature', e)}
                    disabled={uploadingField !== null}
                    className="hidden"
                  />
                </label>
              </div>
              <input
                value={form.signatureUrl}
                onChange={(e) => setField('signatureUrl', e.target.value)}
                placeholder="https://..."
                className="w-full bg-white border border-slate-200/80 rounded-xl px-3 py-2 text-xs font-mono text-slate-700 outline-none focus:border-emerald-500"
              />
              {form.signatureUrl && (
                <div className="h-14 bg-white rounded-xl border border-slate-200/70 p-1.5 flex items-center justify-center">
                  <img src={form.signatureUrl} alt="signature preview" className="max-h-full object-contain" />
                </div>
              )}
            </div>

            {/* Stamp Image */}
            <div className="p-3.5 rounded-2xl bg-slate-50/70 border border-slate-200/70 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-600 uppercase tracking-wider">URL ตราประทับบริษัท</label>
                <label
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border font-semibold text-[11px] cursor-pointer transition-colors ${
                    uploadingField === 'stampUrl'
                      ? 'bg-slate-100 text-slate-400 border-slate-200'
                      : 'bg-white text-slate-700 border-slate-200/80 hover:bg-slate-50'
                  }`}
                >
                  {uploadingField === 'stampUrl' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                  อัปโหลด
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => uploadImage('stampUrl', 'org-stamp', e)}
                    disabled={uploadingField !== null}
                    className="hidden"
                  />
                </label>
              </div>
              <input
                value={form.stampUrl}
                onChange={(e) => setField('stampUrl', e.target.value)}
                placeholder="https://..."
                className="w-full bg-white border border-slate-200/80 rounded-xl px-3 py-2 text-xs font-mono text-slate-700 outline-none focus:border-emerald-500"
              />
              {form.stampUrl && (
                <div className="h-14 bg-white rounded-xl border border-slate-200/70 p-1.5 flex items-center justify-center">
                  <img src={form.stampUrl} alt="stamp preview" className="max-h-full object-contain" />
                </div>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-600 uppercase tracking-wider block mb-1.5">
                หมายเหตุท้ายเอกสาร (Document Footer Note)
              </label>
              <textarea
                rows={2}
                value={form.docFooterNote}
                onChange={(e) => setField('docFooterNote', e.target.value)}
                placeholder="ข้อความที่แสดงท้ายเอกสารทุกฉบับ เช่น เงื่อนไขการรับสินค้า/เคลมภายใน 7 วัน"
                className="w-full bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-white text-xs font-semibold shadow-sm active:scale-95 transition-all disabled:opacity-50"
            style={{ background: form.brandingColor || '#0ea5e9' }}
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} บันทึกการตั้งค่าองค์กร
          </button>
        </div>

        <LineOaSettingsCard />

        <OrgMembers />
      </div>
    </div>
  );
}

const MEMBER_ROLES = ['Viewer', 'Staff', 'Staff - Inbound', 'Staff - Picker', 'Staff - QC & Pack', 'Staff - Dispatch', 'Staff - Inventory', 'Staff - Outbound', 'Manager', 'Admin', 'Super Admin'];

// Users from OTHER organizations who can switch into this one (org_memberships).
function OrgMembers() {
  const [members, setMembers] = useState<Array<{ userId: string; username: string; role: string; status: string }>>([]);
  const [migrated, setMigrated] = useState(true);
  const [username, setUsername] = useState('');
  const [role, setRole] = useState('Staff');
  const [busy, setBusy] = useState(false);

  const load = () => fetch('/api/admin/org-members', { cache: 'no-store' })
    .then((r) => r.json()).then((d) => { setMembers(d.members || []); setMigrated(d.migrated !== false); }).catch(() => {});
  useEffect(() => { load(); }, []);

  const call = async (method: 'POST' | 'DELETE', body: object, ok: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/org-members', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'ไม่สำเร็จ');
      toast.success(ok); setUsername(''); load();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <div className="nx-glass-card p-6 space-y-4">
      <div>
        <h2 className="text-lg font-bold text-slate-900">สมาชิกจากองค์กรอื่น</h2>
        <p className="text-sm text-slate-600">ให้ผู้ใช้ที่มีบัญชีในองค์กรอื่นเข้ามาทำงานในองค์กรนี้ได้ — เขาสลับองค์กรได้จากแถบเมนูซ้าย</p>
      </div>
      {!migrated ? (
        <p className="text-sm text-amber-700 bg-amber-500/15 border border-amber-500/25 px-3 py-2 rounded-xl">ต้องรัน sql/20260925_cost_ratelimit_memberships.sql ก่อนใช้งานส่วนนี้</p>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row gap-2">
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ชื่อผู้ใช้ (username)"
              className="flex-1 bg-white/90 border border-slate-200/80 rounded-xl px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-emerald-500" />
            <select value={role} onChange={(e) => setRole(e.target.value)}
              className="bg-white/90 border border-slate-200/80 rounded-xl px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500">
              {MEMBER_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button disabled={busy || !username.trim()} onClick={() => call('POST', { username: username.trim(), role }, 'เพิ่มสมาชิกแล้ว')}
              className="px-5 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50 transition-colors">เพิ่ม</button>
          </div>
          {members.length === 0 ? (
            <p className="text-sm text-slate-500">ยังไม่มีสมาชิกจากองค์กรอื่น</p>
          ) : (
            <div className="divide-y divide-slate-200/70 rounded-2xl border border-slate-200/80 bg-white/60 overflow-hidden">
              {members.map((m) => (
                <div key={m.userId} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-white/80 transition-colors">
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-slate-900 truncate">{m.username}</div>
                    <div className="text-xs text-slate-500">{m.role}{m.status !== 'Active' ? ` · ${m.status}` : ''}</div>
                  </div>
                  <button disabled={busy} onClick={() => confirm(`นำ ${m.username} ออกจากองค์กรนี้?`) && call('DELETE', { userId: m.userId }, 'นำออกแล้ว')}
                    className="px-3 py-1 rounded-full text-xs font-semibold text-rose-700 bg-rose-500/12 border border-rose-500/20 hover:bg-rose-500/20 disabled:opacity-50 transition-colors">นำออก</button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
