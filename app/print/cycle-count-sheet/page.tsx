'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { DocumentShell, DocLoading } from '@/components/print/DocumentShell';
import SignatureSlot from '@/components/print/SignatureSlot';

interface SheetLine {
  sku: string;
  name: string;
  location: string;
  systemQty: number;
}

// ใบนับสต็อก (Count Sheet) — พิมพ์ก่อนออกไปนับหน้างาน ให้พนักงานจดยอดนับจริงด้วยมือ
// ?blind=1 (ค่าเริ่มต้น) ซ่อนยอดในระบบ  |  ?blind=0 แสดงยอดในระบบ
// ?date=YYYY-MM-DD วันที่รอบนับ  |  ?note= หมายเหตุรอบนับ
function CycleCountSheetDoc() {
  const params = useSearchParams();
  const blind = params.get('blind') !== '0';
  const dateParam = params.get('date') || new Date().toISOString().split('T')[0];
  const note = params.get('note') || '';

  const [lines, setLines] = useState<SheetLine[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/products', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : []))
      .then((data: any[]) => {
        const rows: SheetLine[] = (Array.isArray(data) ? data : []).map(p => ({
          sku: String(p.id || p.name || ''),
          name: String(p.name || p.id || ''),
          location: String(p.location || '-'),
          systemQty: Number(p.stock) || 0,
        }));
        // เรียงตามพิกัด เพื่อให้เดินนับตามแนวชั้นวางได้ต่อเนื่อง
        rows.sort((a, b) => a.location.localeCompare(b.location, 'th', { numeric: true }) || a.sku.localeCompare(b.sku));
        setLines(rows);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <DocLoading />;
  if (lines.length === 0) return <div className="min-h-screen grid place-items-center text-slate-500">ไม่พบรายการสินค้าสำหรับตรวจนับ</div>;

  const dateLabel = new Date(dateParam).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
  const docNo = `CS-${dateParam.slice(2).replace(/-/g, '')}`;

  return (
    <DocumentShell
      docType="ใบนับสต็อก"
      docTypeEn="Cycle Count Sheet"
      docNo={docNo}
      printLabel="พิมพ์ใบนับ"
      meta={[
        { label: 'วันที่รอบนับ', value: dateLabel },
        { label: 'จำนวนรายการ', value: `${lines.length} รายการ` },
        { label: 'โหมด', value: blind ? 'Blind Count (ซ่อนยอดระบบ)' : 'แสดงยอดระบบ' },
        ...(note ? [{ label: 'หมายเหตุ', value: note }] : []),
      ]}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b-2 border-slate-300">
              <th className="py-2 pr-2 font-semibold w-8">#</th>
              <th className="py-2 px-2 font-semibold">พิกัด</th>
              <th className="py-2 px-2 font-semibold">รหัส / สินค้า</th>
              {!blind && <th className="py-2 px-2 font-semibold text-right">ยอดระบบ</th>}
              <th className="py-2 px-2 font-semibold text-center w-28">นับจริง</th>
              <th className="py-2 px-2 font-semibold text-center w-28">นับซ้ำ</th>
              <th className="py-2 pl-2 font-semibold w-40">หมายเหตุ</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${l.sku}-${i}`} className="border-b border-slate-200 break-inside-avoid">
                <td className="py-3 pr-2 text-slate-400 text-xs">{i + 1}</td>
                <td className="py-3 px-2 font-mono font-bold text-xs whitespace-nowrap">{l.location}</td>
                <td className="py-3 px-2">
                  <div className="font-semibold text-slate-900 text-xs">{l.sku}</div>
                  {l.name !== l.sku && <div className="text-[11px] text-slate-500">{l.name}</div>}
                </td>
                {!blind && (
                  <td className="py-3 px-2 text-right font-mono text-slate-600 tabular-nums">{l.systemQty.toLocaleString()}</td>
                )}
                <td className="py-3 px-2"><div className="h-7 border-b border-slate-400" /></td>
                <td className="py-3 px-2"><div className="h-7 border-b border-slate-300 border-dashed" /></td>
                <td className="py-3 pl-2"><div className="h-7 border-b border-slate-300 border-dashed" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 gap-8 mt-12 pt-6 border-t border-slate-200 text-sm break-inside-avoid">
        <SignatureSlot docType="cycle-count-sheet" docId={docNo} role="counter" label="ผู้ตรวจนับ (Counter)" />
        <SignatureSlot docType="cycle-count-sheet" docId={docNo} role="approver" label="ผู้ตรวจสอบ / หัวหน้าคลัง" />
      </div>
    </DocumentShell>
  );
}

export default function CycleCountSheetPrintPage() {
  return (
    <Suspense fallback={<DocLoading />}>
      <CycleCountSheetDoc />
    </Suspense>
  );
}
