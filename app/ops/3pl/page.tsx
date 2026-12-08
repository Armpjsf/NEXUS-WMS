'use client';

import React, { useState, useEffect } from 'react';
import {
  Building2,
  Plus,
  Search,
  RefreshCw,
  Calculator,
  Printer,
  Sparkles,
  Users,
  X,
  Landmark,
  ShieldCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { ThirdPartyClient, BillingPeriodCalculation } from '@/lib/billingEngine';
import { ExperimentalBanner } from '@/components/ui/ExperimentalBanner';
import { errorMessage } from '@/lib/errors';
import { getContrastTextColor } from '@/components/print/DocumentShell';

interface OrgPrintProfile {
  name: string;
  legalName: string;
  legalNameEn: string;
  taxId: string;
  taxBranchCode: string;
  address: string;
  phone: string;
  email: string;
  logoUrl: string;
  brandingColor: string;
  accentColor: string;
  bankName: string;
  bankAccountNo: string;
  bankAccountName: string;
  signatoryName: string;
  signatoryTitle: string;
  signatureUrl: string;
  stampUrl: string;
  docFooterNote: string;
}

const DEFAULT_ORG_PROFILE: OrgPrintProfile = {
  name: 'NEXUS WMS',
  legalName: '',
  legalNameEn: '',
  taxId: '',
  taxBranchCode: '',
  address: '',
  phone: '',
  email: '',
  logoUrl: '',
  brandingColor: '#0ea5e9',
  accentColor: '#10b981',
  bankName: '',
  bankAccountNo: '',
  bankAccountName: '',
  signatoryName: '',
  signatoryTitle: '',
  signatureUrl: '',
  stampUrl: '',
  docFooterNote: '',
};

export default function ThreePlBillingPage() {
  const [clients, setClients] = useState<ThirdPartyClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedClient, setSelectedClient] = useState<ThirdPartyClient | null>(null);
  const [showAddClientModal, setShowAddClientModal] = useState(false);
  const [isCalculating, setIsCalculating] = useState(false);
  const [isLoadingUsage, setIsLoadingUsage] = useState(false);
  const [billingResult, setBillingResult] = useState<{
    invoiceNumber: string;
    calculation: BillingPeriodCalculation;
  } | null>(null);
  const [orgProfile, setOrgProfile] = useState<OrgPrintProfile>(DEFAULT_ORG_PROFILE);

  // Billing Params Form State
  const [billingDays, setBillingDays] = useState(30);
  const [occupiedCbm, setOccupiedCbm] = useState(0);
  const [ordersCount, setOrdersCount] = useState(0);
  const [itemsCount, setItemsCount] = useState(0);

  // New Client Form State
  const [newClientName, setNewClientName] = useState('');
  const [newContactPerson, setNewContactPerson] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newStorageRate, setNewStorageRate] = useState(0);
  const [newPickBase, setNewPickBase] = useState(0);
  const [newPickItem, setNewPickItem] = useState(0);

  const fetchClients = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/3pl/clients');
      const data = await res.json();
      if (data.clients) {
        setClients(data.clients);
        if (data.clients.length > 0 && !selectedClient) {
          setSelectedClient(data.clients[0]);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchClients();
    fetch('/api/org', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : {}))
      .then((d: Record<string, any>) => {
        setOrgProfile({
          name: d.name || 'NEXUS WMS',
          legalName: d.legalName || '',
          legalNameEn: d.legalNameEn || '',
          taxId: d.taxId || '',
          taxBranchCode: d.taxBranchCode || '',
          address: d.address || '',
          phone: d.phone || '',
          email: d.email || '',
          logoUrl: d.documentLogo || d.brandingLogo || '',
          brandingColor: d.brandingColor || '#0ea5e9',
          accentColor: d.accentColor || '#10b981',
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
      .catch(() => {});
  }, []);

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/3pl/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientName: newClientName,
          contactPerson: newContactPerson,
          phone: newPhone,
          email: newEmail,
          storageRatePerCbmDay: newStorageRate,
          pickFeeBase: newPickBase,
          pickFeePerItem: newPickItem,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success('เพิ่มผู้ว่าจ้างใหม่เรียบร้อย');
        setShowAddClientModal(false);
        fetchClients();
      } else {
        toast.error(data.error || 'ล้มเหลว');
      }
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const handleLoadLiveUsage = async () => {
    if (!selectedClient) return;
    setIsLoadingUsage(true);
    try {
      const params = new URLSearchParams({
        clientCode: selectedClient.clientCode || '',
        clientId: selectedClient.id || '',
        clientName: selectedClient.clientName || '',
        daysCount: String(billingDays || 30),
      });
      const res = await fetch(`/api/3pl/billing/generate?${params.toString()}`);
      const data = await res.json();
      if (data.success) {
        const usage = data.usage || data;
        setOccupiedCbm(Number(usage.avgOccupiedCbm || 0));
        setOrdersCount(Number(usage.ordersCount || 0));
        setItemsCount(Number(usage.itemsCount || 0));
        toast.success(
          `ดึงยอดจริงจากคลังแล้ว: ${Number(usage.avgOccupiedCbm || 0)} CBM, ${Number(usage.ordersCount || 0)} ออเดอร์, ${Number(usage.itemsCount || 0)} ชิ้น`
        );
      } else {
        toast.error(data.error || 'ดึงข้อมูลการใช้งานไม่สำเร็จ');
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setIsLoadingUsage(false);
    }
  };

  const handleGenerateBilling = async () => {
    if (!selectedClient) return;
    setIsCalculating(true);
    try {
      const res = await fetch('/api/3pl/billing/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: selectedClient.id,
          clientName: selectedClient.clientName,
          daysCount: Number(billingDays),
          avgOccupiedCbm: Number(occupiedCbm),
          ordersCount: Number(ordersCount),
          itemsCount: Number(itemsCount),
          storageRatePerCbmDay: selectedClient.storageRatePerCbmDay,
          pickFeeBase: selectedClient.pickFeeBase,
          pickFeePerItem: selectedClient.pickFeePerItem,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setBillingResult({
          invoiceNumber: data.invoiceNumber,
          calculation: data.calculation,
        });
        toast.success('คำนวณบิลค่าบริการคลังสำเร็จ!');
      } else {
        toast.error(data.error);
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setIsCalculating(false);
    }
  };

  const filteredClients = clients.filter(
    (c) =>
      c.clientName.toLowerCase().includes(search.toLowerCase()) ||
      c.clientCode.toLowerCase().includes(search.toLowerCase())
  );

  const brandColor = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(orgProfile.brandingColor)
    ? orgProfile.brandingColor
    : '#0ea5e9';
  const accentColor = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(orgProfile.accentColor)
    ? orgProfile.accentColor
    : '#10b981';
  const brandContrast = getContrastTextColor(brandColor);
  const issuerDisplayName = orgProfile.legalName || orgProfile.name || 'NEXUS WMS';

  return (
    <div className="theme-nexus-hybrid relative min-h-screen px-4 py-6 pb-28 sm:px-6 lg:p-8 text-slate-900 print:bg-white print:p-0">
      <style jsx global>{`
        @media print {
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
          .invoice-3pl-sheet,
          .invoice-3pl-sheet * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          .invoice-3pl-sheet {
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
          }
        }
      `}</style>
      <div className="mx-auto max-w-7xl space-y-6 print:max-w-none print:space-y-0">
        <div className="print:hidden">
          <ExperimentalBanner>
            ตัวคำนวณค่าบริการเป็นแบบร่าง — ปริมาณพื้นที่/ออเดอร์มาจากที่กรอกเอง ยังไม่ดึงจากการใช้งานจริง และยังไม่บันทึกเป็นใบแจ้งหนี้
          </ExperimentalBanner>
        </div>

        {/* Open Hybrid Header */}
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between pt-1 print:hidden">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-800 bg-white/70 backdrop-blur-md border border-white/85 px-2.5 py-0.5 rounded-full shadow-xs">
                <Sparkles className="w-3 h-3 text-sky-600" />
                3PL Multi-Tenancy & Automated Billing
              </span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold text-slate-900 tracking-tight flex items-center gap-3">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-500/12 border border-sky-500/20 text-sky-700">
                <Building2 className="w-5 h-5" />
              </span>
              <span>3PL Client Portal & Automated Billing</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              ระบบบริหารคลังรับฝากสินค้าสำหรับแบรนด์ลูกค้า และระบบคำนวณค่าฝากเก็บ / ค่าหยิบ-แพ็คอัตโนมัติ
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={fetchClients}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-full bg-white/80 hover:bg-white border border-slate-200/80 px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 shadow-xs transition disabled:opacity-50"
              title="รีเฟรช"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-emerald-600 ${loading ? 'animate-spin' : ''}`} />
              <span>รีเฟรช</span>
            </button>
            <button
              onClick={() => setShowAddClientModal(true)}
              className="inline-flex items-center gap-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 text-xs font-semibold shadow-sm transition"
            >
              <Plus className="w-4 h-4" />
              <span>เพิ่มผู้ว่าจ้างใหม่</span>
            </button>
          </div>
        </div>

        {/* Main Grid: Client List & Detail/Billing Simulator */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 print:block">
          {/* Left Column: Client List */}
          <div className="nx-glass-card p-5 space-y-4 print:hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-3">
              <h2 className="font-bold text-slate-900 text-sm">
                รายชื่อลูกค้า 3PL <span className="text-slate-500 font-normal tabular-nums">({clients.length})</span>
              </h2>
              <div className="relative w-44">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="ค้นหาแบรนด์..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white/90 border border-slate-200/80 rounded-full text-slate-900 placeholder-slate-400 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-0.5">
              {loading ? (
                <div className="p-6 text-center text-slate-500 text-xs">กำลังโหลด...</div>
              ) : filteredClients.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-xs border border-dashed border-slate-300 rounded-2xl bg-white/50">
                  <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <p className="font-semibold text-slate-800">ยังไม่มีรายชื่อผู้ว่าจ้าง 3PL</p>
                  <p className="mt-1">กดปุ่ม &quot;เพิ่มผู้ว่าจ้างใหม่&quot; เพื่อบันทึกสัญญาจัดเก็บและอัตราค่าบริการ</p>
                </div>
              ) : (
                filteredClients.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => {
                      setSelectedClient(c);
                      setBillingResult(null);
                    }}
                    className={`p-3.5 rounded-2xl border transition cursor-pointer ${
                      selectedClient?.id === c.id
                        ? 'bg-sky-500/10 border-sky-500/40 ring-1 ring-sky-500/30 shadow-xs'
                        : 'bg-white/75 hover:bg-white border-slate-200/80'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-slate-900 text-xs">{c.clientName}</span>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-sky-500/12 text-sky-700 border border-sky-500/20">
                        {c.clientCode}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">ผู้ติดต่อ: {c.contactPerson || '-'}</div>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-600 pt-2 border-t border-slate-200/70 tabular-nums">
                      <span>
                        ค่าฝาก: <strong className="text-sky-700">฿{c.storageRatePerCbmDay}</strong>/CBM
                      </span>
                      <span>
                        ค่าหยิบ: <strong className="text-emerald-700">฿{c.pickFeeBase}</strong>/บิล
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right Columns: Selected Client Profile & Billing Engine Simulator */}
          <div className="lg:col-span-2 space-y-6 print:w-full print:space-y-0">
            {selectedClient ? (
              <>
                {/* Profile Card */}
                <div className="nx-glass-card p-6 space-y-5 print:hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-4">
                    <div>
                      <h2 className="text-lg font-bold text-slate-900">{selectedClient.clientName}</h2>
                      <p className="text-xs text-sky-700 font-mono font-semibold mt-0.5">
                        รหัสลูกค้า: {selectedClient.clientCode}
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/12 text-emerald-700 border border-emerald-500/20">
                      สัญญาใช้งานปกติ (Active)
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3.5 bg-white/80 rounded-2xl border border-slate-200/80">
                      <span className="text-slate-500 block text-[11px] font-medium">ค่าฝากเก็บ (Storage Rate)</span>
                      <strong className="text-base font-bold text-slate-900 tabular-nums mt-0.5 block">
                        ฿{selectedClient.storageRatePerCbmDay}
                      </strong>
                      <span className="text-[10px] text-slate-500 block">/ CBM / วัน</span>
                    </div>
                    <div className="p-3.5 bg-white/80 rounded-2xl border border-slate-200/80">
                      <span className="text-slate-500 block text-[11px] font-medium">ค่าหยิบพื้นฐาน (Base Pick)</span>
                      <strong className="text-base font-bold text-slate-900 tabular-nums mt-0.5 block">
                        ฿{selectedClient.pickFeeBase}
                      </strong>
                      <span className="text-[10px] text-slate-500 block">/ ออเดอร์</span>
                    </div>
                    <div className="p-3.5 bg-white/80 rounded-2xl border border-slate-200/80">
                      <span className="text-slate-500 block text-[11px] font-medium">ค่าหยิบชิ้นถัดไป (Item Fee)</span>
                      <strong className="text-base font-bold text-slate-900 tabular-nums mt-0.5 block">
                        ฿{selectedClient.pickFeePerItem}
                      </strong>
                      <span className="text-[10px] text-slate-500 block">/ ชิ้น</span>
                    </div>
                    <div className="p-3.5 bg-white/80 rounded-2xl border border-slate-200/80">
                      <span className="text-slate-500 block text-[11px] font-medium">ค่ากล่อง & วัสดุแพ็ค</span>
                      <strong className="text-base font-bold text-slate-900 tabular-nums mt-0.5 block">
                        ฿{selectedClient.packMaterialFee}
                      </strong>
                      <span className="text-[10px] text-slate-500 block">/ กล่องพัสดุ</span>
                    </div>
                  </div>

                  {/* Billing Generator Parameters */}
                  <div className="bg-slate-50/80 p-4 rounded-2xl border border-slate-200/80 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                        <Calculator className="w-4 h-4 text-amber-600" />
                        คำนวณบิลรอบค่าบริการ (Automated Invoice Calculation)
                      </h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleLoadLiveUsage}
                          disabled={isLoadingUsage}
                          className="px-3.5 py-1.5 bg-white hover:bg-slate-50 border border-sky-500/30 text-sky-700 rounded-full text-xs font-semibold shadow-xs transition flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isLoadingUsage ? 'animate-spin' : ''}`} />
                          {isLoadingUsage ? 'กำลังดึงข้อมูล...' : 'ดึงยอดใช้งานจริงจากคลัง (Load Live Usage)'}
                        </button>
                        <button
                          onClick={handleGenerateBilling}
                          disabled={isCalculating}
                          className="px-4 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-900 rounded-full text-xs font-bold shadow-xs transition flex items-center gap-1 disabled:opacity-50"
                        >
                          {isCalculating ? 'กำลังคำนวณ...' : '⚡ คำนวณบิลทันที'}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <label className="block text-slate-600 font-medium mb-1">จำนวนวันรอบบิล (วัน)</label>
                        <input
                          type="number"
                          min="1"
                          value={billingDays}
                          onChange={(e) => setBillingDays(Number(e.target.value))}
                          className="w-full px-3 py-2 bg-white border border-slate-200/80 rounded-xl text-slate-900 font-bold tabular-nums focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 font-medium mb-1">พื้นที่เฉลี่ย (CBM)</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={occupiedCbm}
                          onChange={(e) => setOccupiedCbm(Number(e.target.value))}
                          className="w-full px-3 py-2 bg-white border border-slate-200/80 rounded-xl text-slate-900 font-bold tabular-nums focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 font-medium mb-1">ยอดออเดอร์ที่แพ็ค (ใบ)</label>
                        <input
                          type="number"
                          min="0"
                          value={ordersCount}
                          onChange={(e) => setOrdersCount(Number(e.target.value))}
                          className="w-full px-3 py-2 bg-white border border-slate-200/80 rounded-xl text-slate-900 font-bold tabular-nums focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 font-medium mb-1">ยอดชิ้นสินค้าที่หยิบ (ชิ้น)</label>
                        <input
                          type="number"
                          min="0"
                          value={itemsCount}
                          onChange={(e) => setItemsCount(Number(e.target.value))}
                          className="w-full px-3 py-2 bg-white border border-slate-200/80 rounded-xl text-slate-900 font-bold tabular-nums focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Billing Result Invoice Preview (Enterprise Branded Proforma Invoice) */}
                {billingResult && (
                  <div className="invoice-3pl-sheet bg-white rounded-2xl border border-slate-200/90 shadow-xl overflow-hidden text-slate-800">
                    {/* Top Brand Gradient Ribbon */}
                    <div
                      className="h-[6px] w-full"
                      style={{ background: `linear-gradient(90deg, ${brandColor}, ${accentColor})` }}
                    />

                    <div className="p-6 sm:p-8 print:p-4 space-y-6">
                      {/* Split Branded Header */}
                      <div className="flex flex-col sm:flex-row justify-between items-start gap-5 pb-5 border-b border-slate-200">
                        <div className="flex items-start gap-4 min-w-0 flex-1">
                          <div
                            className="w-14 h-14 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs grid place-items-center shrink-0 overflow-hidden font-black text-lg"
                            style={
                              orgProfile.logoUrl
                                ? { backgroundColor: '#ffffff' }
                                : {
                                    background: `linear-gradient(135deg, ${brandColor}, ${accentColor})`,
                                    color: brandContrast,
                                    borderColor: 'transparent',
                                  }
                            }
                          >
                            {orgProfile.logoUrl ? (
                              <img
                                src={orgProfile.logoUrl}
                                alt={issuerDisplayName}
                                className="w-full h-full object-contain"
                              />
                            ) : (
                              issuerDisplayName.trim().charAt(0).toUpperCase()
                            )}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="text-lg font-black tracking-tight text-slate-900">
                              {issuerDisplayName}
                            </div>
                            {orgProfile.legalNameEn && (
                              <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: brandColor }}>
                                {orgProfile.legalNameEn}
                              </div>
                            )}
                            {orgProfile.address && (
                              <div className="text-xs text-slate-600 leading-relaxed">{orgProfile.address}</div>
                            )}
                            {(orgProfile.taxId || orgProfile.phone) && (
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                {orgProfile.taxId && (
                                  <span>
                                    เลขประจำตัวผู้เสียภาษี:{' '}
                                    <strong className="font-mono text-slate-700">{orgProfile.taxId}</strong>
                                    {orgProfile.taxBranchCode ? ` (สาขา ${orgProfile.taxBranchCode})` : ''}
                                  </span>
                                )}
                                {orgProfile.taxId && orgProfile.phone ? ' · ' : ''}
                                {orgProfile.phone ? `โทร: ${orgProfile.phone}` : ''}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0 flex flex-col items-end">
                          <div
                            className="inline-flex flex-col items-end px-3.5 py-2 rounded-2xl"
                            style={{
                              backgroundColor: `${brandColor}14`,
                              border: `1px solid ${brandColor}45`,
                            }}
                          >
                            <span className="text-base font-black text-slate-900 leading-tight">
                              ใบแจ้งหนี้ค่าบริการคลังสินค้า
                            </span>
                            <span
                              className="text-[10px] font-extrabold uppercase tracking-[0.16em] mt-0.5"
                              style={{ color: brandColor }}
                            >
                              3PL Proforma Invoice
                            </span>
                          </div>

                          <div className="mt-2.5 flex items-center gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              เลขที่เอกสาร
                            </span>
                            <span
                              className="px-3 py-1 rounded-lg font-mono font-bold text-xs tabular-nums shadow-xs"
                              style={{ backgroundColor: brandColor, color: brandContrast }}
                            >
                              {billingResult.invoiceNumber}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                            วันที่ออกเอกสาร: {new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' })}
                          </div>

                          <button
                            onClick={() => window.print()}
                            className="mt-2.5 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-sm cursor-pointer print:hidden"
                            style={{
                              background: `linear-gradient(135deg, ${brandColor}, ${accentColor})`,
                              color: brandContrast,
                            }}
                          >
                            <Printer className="w-3.5 h-3.5" /> พิมพ์ / ส่งออก PDF
                          </button>
                        </div>
                      </div>

                      {/* Info Cards: Issuer & 3PL Client */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                        <div
                          className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-1"
                          style={{ borderLeftWidth: '4px', borderLeftColor: brandColor }}
                        >
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                            ผู้ให้บริการคลังสินค้า (Service Provider)
                          </div>
                          <div className="font-bold text-slate-900 text-sm">{issuerDisplayName}</div>
                          {orgProfile.address && <div className="text-slate-600">{orgProfile.address}</div>}
                          {(orgProfile.taxId || orgProfile.phone) && (
                            <div className="text-slate-500 tabular-nums">
                              {orgProfile.taxId ? `Tax ID: ${orgProfile.taxId}` : ''}
                              {orgProfile.taxId && orgProfile.phone ? ' · ' : ''}
                              {orgProfile.phone ? `โทร: ${orgProfile.phone}` : ''}
                            </div>
                          )}
                        </div>

                        <div
                          className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-1"
                          style={{ borderLeftWidth: '4px', borderLeftColor: accentColor }}
                        >
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                            เรียกเก็บจากผู้ว่าจ้าง (Billed To · 3PL Client)
                          </div>
                          <div className="font-bold text-slate-900 text-sm">{selectedClient.clientName}</div>
                          <div className="text-slate-600 font-mono">
                            รหัสผู้ว่าจ้าง: <strong className="text-slate-800">{selectedClient.clientCode}</strong>
                          </div>
                          <div className="text-slate-500">
                            ผู้ติดต่อ: {selectedClient.contactPerson || '-'}
                            {selectedClient.phone ? ` · โทร: ${selectedClient.phone}` : ''}
                          </div>
                          {selectedClient.email && <div className="text-slate-500">{selectedClient.email}</div>}
                        </div>
                      </div>

                      {/* Billing Usage Metrics Strip */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="rounded-xl border border-slate-200 bg-white p-3">
                          <div className="text-[10px] font-bold uppercase text-slate-400">รอบระยะเวลา</div>
                          <div className="text-base font-black text-slate-900 tabular-nums mt-0.5">
                            {billingResult.calculation.totalDays} วัน
                          </div>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-3">
                          <div className="text-[10px] font-bold uppercase text-slate-400">พื้นที่จัดเก็บเฉลี่ย</div>
                          <div className="text-base font-black text-slate-900 tabular-nums mt-0.5">
                            {billingResult.calculation.occupiedCbm} CBM
                          </div>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-3">
                          <div className="text-[10px] font-bold uppercase text-slate-400">ออเดอร์ที่แพ็คส่ง</div>
                          <div className="text-base font-black text-slate-900 tabular-nums mt-0.5">
                            {billingResult.calculation.totalOrdersFulfilled.toLocaleString('th-TH')} ใบ
                          </div>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-white p-3">
                          <div className="text-[10px] font-bold uppercase text-slate-400">จำนวนชิ้นที่หยิบ</div>
                          <div className="text-base font-black text-slate-900 tabular-nums mt-0.5">
                            {billingResult.calculation.totalItemsPicked.toLocaleString('th-TH')} ชิ้น
                          </div>
                        </div>
                      </div>

                      {/* Line Items Table (Dark Enterprise Header + Zebra Rows) */}
                      <div className="overflow-x-auto rounded-xl border border-slate-200">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr
                              className="text-left text-[11px] font-bold uppercase tracking-wider text-white"
                              style={{ backgroundColor: '#0F172A', borderBottom: `2px solid ${brandColor}` }}
                            >
                              <th className="py-2.5 px-3 w-10 text-center">#</th>
                              <th className="py-2.5 px-3">รายการค่าบริการ (Description)</th>
                              <th className="py-2.5 px-3 text-right">ปริมาณ & อัตราค่าบริการ</th>
                              <th className="py-2.5 px-3 text-right w-36">จำนวนเงิน (THB)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            <tr className="bg-white">
                              <td className="py-3 px-3 text-center text-slate-400 font-bold tabular-nums">1</td>
                              <td className="py-3 px-3 font-semibold text-slate-800">
                                ค่าบริการจัดเก็บสินค้า (Storage Fee)
                              </td>
                              <td className="py-3 px-3 text-right text-slate-600 tabular-nums">
                                {billingResult.calculation.occupiedCbm} CBM × {billingResult.calculation.totalDays} วัน @ ฿
                                {selectedClient.storageRatePerCbmDay}
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                                ฿
                                {billingResult.calculation.storageAmount.toLocaleString('th-TH', {
                                  minimumFractionDigits: 2,
                                })}
                              </td>
                            </tr>
                            <tr className="bg-[#F8FAFC]">
                              <td className="py-3 px-3 text-center text-slate-400 font-bold tabular-nums">2</td>
                              <td className="py-3 px-3 font-semibold text-slate-800">
                                ค่าบริการหยิบ-แพ็คตามออเดอร์ (Base Order Fee)
                              </td>
                              <td className="py-3 px-3 text-right text-slate-600 tabular-nums">
                                {billingResult.calculation.totalOrdersFulfilled.toLocaleString('th-TH')} ออเดอร์ @ ฿
                                {selectedClient.pickFeeBase}
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                                ฿
                                {billingResult.calculation.baseOrderFee.toLocaleString('th-TH', {
                                  minimumFractionDigits: 2,
                                })}
                              </td>
                            </tr>
                            <tr className="bg-white">
                              <td className="py-3 px-3 text-center text-slate-400 font-bold tabular-nums">3</td>
                              <td className="py-3 px-3 font-semibold text-slate-800">
                                ค่าบริการหยิบสินค้าชิ้นถัดไป (Item Pick Fee)
                              </td>
                              <td className="py-3 px-3 text-right text-slate-600 tabular-nums">
                                {billingResult.calculation.totalItemsPicked.toLocaleString('th-TH')} ชิ้น @ ฿
                                {selectedClient.pickFeePerItem}
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                                ฿
                                {billingResult.calculation.itemPickFee.toLocaleString('th-TH', {
                                  minimumFractionDigits: 2,
                                })}
                              </td>
                            </tr>
                            <tr className="bg-[#F8FAFC]">
                              <td className="py-3 px-3 text-center text-slate-400 font-bold tabular-nums">4</td>
                              <td className="py-3 px-3 font-semibold text-slate-800">
                                ค่าวัสดุบรรจุภัณฑ์และกล่องพัสดุ (Packing Materials)
                              </td>
                              <td className="py-3 px-3 text-right text-slate-600 tabular-nums">
                                {billingResult.calculation.totalOrdersFulfilled.toLocaleString('th-TH')} กล่อง @ ฿
                                {selectedClient.packMaterialFee}
                              </td>
                              <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                                ฿
                                {billingResult.calculation.packingMaterialsAmount.toLocaleString('th-TH', {
                                  minimumFractionDigits: 2,
                                })}
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>

                      {/* Bottom Summary + Bank + Signatory Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
                        {/* Left: Bank Info + Signatory & Stamp */}
                        <div className="space-y-3 text-xs">
                          {(orgProfile.bankName || orgProfile.bankAccountNo || orgProfile.bankAccountName) && (
                            <div
                              className="rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 space-y-1"
                              style={{ borderLeftWidth: '4px', borderLeftColor: accentColor }}
                            >
                              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                                <Landmark className="w-3.5 h-3.5" style={{ color: accentColor }} />
                                <span>ข้อมูลบัญชีธนาคารสำหรับโอนชำระ</span>
                              </div>
                              {orgProfile.bankName && (
                                <div className="text-slate-700 font-semibold">
                                  ธนาคาร: <span className="text-slate-900">{orgProfile.bankName}</span>
                                </div>
                              )}
                              {orgProfile.bankAccountNo && (
                                <div className="text-slate-700">
                                  เลขที่บัญชี:{' '}
                                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                                    {orgProfile.bankAccountNo}
                                  </span>
                                </div>
                              )}
                              {orgProfile.bankAccountName && (
                                <div className="text-slate-600">
                                  ชื่อบัญชี:{' '}
                                  <span className="font-semibold text-slate-800">{orgProfile.bankAccountName}</span>
                                </div>
                              )}
                            </div>
                          )}

                          {(orgProfile.signatoryName || orgProfile.signatureUrl || orgProfile.stampUrl) && (
                            <div className="rounded-xl border border-slate-200 bg-white p-3.5 flex items-center justify-between gap-4">
                              <div className="space-y-1">
                                <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                                  <ShieldCheck className="w-3.5 h-3.5" style={{ color: brandColor }} />
                                  <span>ผู้มีอำนาจลงนาม</span>
                                </div>
                                {orgProfile.signatureUrl && (
                                  <img
                                    src={orgProfile.signatureUrl}
                                    alt={orgProfile.signatoryName || 'ลายเซ็นผู้มีอำนาจ'}
                                    className="max-h-11 object-contain pt-1"
                                  />
                                )}
                                <div className="font-bold text-slate-900">
                                  {orgProfile.signatoryName || '........................................'}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {orgProfile.signatoryTitle || 'ผู้มีอำนาจลงนาม'}
                                </div>
                              </div>
                              {orgProfile.stampUrl && (
                                <img
                                  src={orgProfile.stampUrl}
                                  alt="ตราประทับบริษัท"
                                  className="h-14 w-14 object-contain opacity-90 shrink-0"
                                />
                              )}
                            </div>
                          )}

                          {orgProfile.docFooterNote && (
                            <div
                              className="rounded-xl px-3.5 py-2.5 text-[11px] text-slate-600 leading-relaxed"
                              style={{
                                backgroundColor: `${brandColor}0D`,
                                border: `1px solid ${brandColor}30`,
                              }}
                            >
                              {orgProfile.docFooterNote}
                            </div>
                          )}
                        </div>

                        {/* Right: Totals & Brand Grand Total Box */}
                        <div className="space-y-2.5 text-xs">
                          <div className="flex justify-between py-2.5 px-4 rounded-xl bg-slate-50 border border-slate-200/90">
                            <span className="font-bold text-slate-700">ยอดรวมก่อนภาษี (Subtotal)</span>
                            <span className="font-mono font-bold text-slate-900 tabular-nums">
                              ฿
                              {billingResult.calculation.subtotal.toLocaleString('th-TH', {
                                minimumFractionDigits: 2,
                              })}
                            </span>
                          </div>

                          <div className="flex justify-between py-2.5 px-4 rounded-xl bg-slate-50 border border-slate-200/90">
                            <span className="text-slate-600 font-medium">ภาษีมูลค่าเพิ่ม (VAT 7%)</span>
                            <span className="font-mono font-semibold text-slate-700 tabular-nums">
                              ฿
                              {billingResult.calculation.taxAmount.toLocaleString('th-TH', {
                                minimumFractionDigits: 2,
                              })}
                            </span>
                          </div>

                          <div
                            className="flex justify-between items-center py-4 px-5 rounded-2xl shadow-md"
                            style={{
                              background: `linear-gradient(135deg, ${brandColor}, ${accentColor})`,
                              color: brandContrast,
                            }}
                          >
                            <div>
                              <div className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                                Grand Total
                              </div>
                              <div className="font-extrabold text-sm">ยอดสุทธิที่ต้องชำระทั้งสิ้น</div>
                            </div>
                            <span className="font-mono font-black text-2xl tabular-nums">
                              ฿
                              {billingResult.calculation.grandTotal.toLocaleString('th-TH', {
                                minimumFractionDigits: 2,
                              })}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="nx-glass-card p-12 text-center text-slate-600 text-sm">
                กรุณาเลือกลูกค้า 3PL จากรายการด้านซ้าย
              </div>
            )}
          </div>
        </div>

        {/* Modal Add Client */}
        {showAddClientModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl p-6 text-xs text-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200/80 pb-3 mb-4">
                <h3 className="text-base font-bold text-slate-900">เพิ่มผู้ว่าจ้างใหม่ (3PL Tenant)</h3>
                <button
                  type="button"
                  onClick={() => setShowAddClientModal(false)}
                  className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleCreateClient} className="space-y-3">
                <div>
                  <label className="block text-slate-600 font-semibold mb-1">ชื่อบริษัท / แบรนด์สินค้า *</label>
                  <input
                    type="text"
                    required
                    placeholder="เช่น บจก. พลังงานสะอาด สยาม"
                    value={newClientName}
                    onChange={(e) => setNewClientName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200/80 rounded-xl bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">ชื่อผู้ติดต่อ</label>
                    <input
                      type="text"
                      value={newContactPerson}
                      onChange={(e) => setNewContactPerson(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200/80 rounded-xl bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-semibold mb-1">เบอร์โทรศัพท์</label>
                    <input
                      type="text"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200/80 rounded-xl bg-slate-50/70 text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200/80">
                  <div>
                    <label className="block text-[10px] text-slate-600 font-semibold mb-1">ค่าฝาก (฿/CBM)</label>
                    <input
                      type="number"
                      value={newStorageRate}
                      onChange={(e) => setNewStorageRate(Number(e.target.value))}
                      className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-900 font-bold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 font-semibold mb-1">ค่าหยิบฐาน (฿)</label>
                    <input
                      type="number"
                      value={newPickBase}
                      onChange={(e) => setNewPickBase(Number(e.target.value))}
                      className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-900 font-bold tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-600 font-semibold mb-1">ชิ้นถัดไป (฿)</label>
                    <input
                      type="number"
                      value={newPickItem}
                      onChange={(e) => setNewPickItem(Number(e.target.value))}
                      className="w-full px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-900 font-bold tabular-nums"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setShowAddClientModal(false)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-full font-semibold"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-full font-semibold shadow-xs"
                  >
                    บันทึก
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
