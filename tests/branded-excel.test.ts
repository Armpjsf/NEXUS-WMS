import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ExcelJS from 'exceljs';
import {
  createBrandedExcelBuffer,
  exportToExcel,
  clearOrgBrandCache,
} from '@/lib/export/excel';

describe('createBrandedExcelBuffer', () => {
  it('generates a modern executive branded Excel workbook with banner, metadata, frozen auto-filter header, zebra rows, and SUM footer', async () => {
    const buffer = await createBrandedExcelBuffer({
      title: 'รายงานมูลค่าสต็อก',
      subtitle: 'คลังสินค้าหลัก กรุงเทพฯ',
      sheetName: 'Valuation',
      brandName: 'ACME Logistics',
      primaryColor: '#0F766E',
      accentColor: '#14B8A6',
      sumColumns: ['qty', 'totalValue'],
      generatedAt: new Date('2026-12-04T09:30:00Z'),
      columns: [
        { key: 'sku', header: 'รหัสสินค้า' },
        { key: 'name', header: 'ชื่อสินค้า' },
        { key: 'qty', header: 'จำนวนคงคลัง' },
        { key: 'totalValue', header: 'มูลค่ารวม (บาท)' },
      ],
      rows: [
        { sku: 'SKU-001', name: 'กล่องกระดาษ A4', qty: 100, totalValue: 2500.5 },
        { sku: 'SKU-002', name: 'เทปกาวใส 2 นิ้ว', qty: 50, totalValue: 750 },
        { sku: 'SKU-003', name: 'ฟิล์มยืดพันพาเลท', qty: 25, totalValue: 3125.25 },
      ],
    });

    expect(buffer.byteLength).toBeGreaterThan(0);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const ws = wb.getWorksheet('Valuation');
    expect(ws).toBeDefined();
    if (!ws) return;

    // Row 1-2: Title banner merged across all columns with brand primary color & Sarabun 14pt bold white
    const bannerCell = ws.getCell('A1');
    expect(String(bannerCell.value)).toContain('ACME Logistics');
    expect(String(bannerCell.value)).toContain('รายงานมูลค่าสต็อก');
    expect(bannerCell.isMerged).toBe(true);
    expect(ws.getCell('D2').master.address).toBe('A1');
    expect(bannerCell.fill).toMatchObject({
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F766E' },
    });
    expect(bannerCell.font).toMatchObject({
      name: 'Sarabun',
      size: 14,
      bold: true,
      color: { argb: 'FFFFFFFF' },
    });

    // Row 3: Metadata strip with soft brand tint + Thai timestamp + count + subtitle
    const metaCell = ws.getCell('A3');
    expect(metaCell.isMerged).toBe(true);
    expect(ws.getCell('D3').master.address).toBe('A3');
    expect(String(metaCell.value)).toContain('จำนวน 3 รายการ');
    expect(String(metaCell.value)).toContain('คลังสินค้าหลัก กรุงเทพฯ');
    expect((metaCell.fill as ExcelJS.FillPattern).fgColor?.argb).toMatch(/^FF[0-9A-F]{6}$/);
    expect((metaCell.fill as ExcelJS.FillPattern).fgColor?.argb).not.toBe('FFFFFFFF');

    // Row 4: Dark header (#0F172A), white bold text, frozen ySplit=4, autoFilter enabled
    const headerA = ws.getCell('A4');
    expect(headerA.value).toBe('รหัสสินค้า');
    expect(headerA.fill).toMatchObject({
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' },
    });
    expect(headerA.font).toMatchObject({
      bold: true,
      color: { argb: 'FFFFFFFF' },
    });

    expect(ws.views[0]).toMatchObject({
      state: 'frozen',
      ySplit: 4,
    });
    expect(ws.autoFilter).toBeTruthy();

    // Data rows (5..7): Zebra striping, borders, number alignment & format
    expect((ws.getCell('A5').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFFFFFF');
    expect((ws.getCell('A6').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFF8FAFC');
    expect(ws.getCell('A5').border?.bottom?.color?.argb).toBe('FFE2E8F0');

    expect(ws.getCell('C5').value).toBe(100);
    expect(ws.getCell('C5').numFmt).toBe('#,##0');
    expect(ws.getCell('C5').alignment?.horizontal).toBe('right');

    expect(ws.getCell('D5').value).toBe(2500.5);
    expect(ws.getCell('D5').numFmt).toBe('#,##0.00');
    expect(ws.getCell('D5').alignment?.horizontal).toBe('right');

    // Auto-fit column widths
    expect((ws.getColumn(2).width || 0)).toBeGreaterThanOrEqual(12);

    // Row 8: Summary footer row with light brand tint, bold font, and real =SUM(...) formulas
    const footerLabel = ws.getCell('A8');
    expect(footerLabel.value).toBe('รวมทั้งหมด');
    expect(footerLabel.font?.bold).toBe(true);
    expect((footerLabel.fill as ExcelJS.FillPattern).fgColor?.argb).not.toBe('FFFFFFFF');

    const qtySumCell = ws.getCell('C8');
    expect(qtySumCell.formula).toBe('SUM(C5:C7)');
    expect(qtySumCell.result).toBe(175);
    expect(qtySumCell.numFmt).toBe('#,##0');

    const valSumCell = ws.getCell('D8');
    expect(valSumCell.formula).toBe('SUM(D5:D7)');
    expect(valSumCell.result).toBeCloseTo(6375.75, 2);
    expect(valSumCell.numFmt).toBe('#,##0.00');
  });

  it('defaults primaryColor to #1E3A8A, infers columns & numeric sums, and sanitizes worksheet names', async () => {
    const buffer = await createBrandedExcelBuffer({
      title: 'Orders Report',
      sheetName: 'Orders:2026/12/04 [All]?*VeryLongSheetNameExceedingLimit',
      rows: [
        { orderNo: 'ORD-001', totalQty: 12, freightCost: 150 },
        { orderNo: 'ORD-002', totalQty: 8, freightCost: 200 },
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const ws = wb.worksheets[0];
    expect(ws).toBeDefined();
    expect(ws.name.length).toBeLessThanOrEqual(31);
    expect(ws.name).not.toMatch(/[\[\]\*\?\/\\:]/);

    // Default brand primary color #1E3A8A
    expect(ws.getCell('A1').fill).toMatchObject({
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E3A8A' },
    });

    // Auto-inferred SUM formulas on numeric columns
    expect(ws.getCell('B7').formula).toBe('SUM(B5:B6)');
    expect(ws.getCell('B7').result).toBe(20);
    expect(ws.getCell('C7').formula).toBe('SUM(C5:C6)');
    expect(ws.getCell('C7').result).toBe(350);
  });
});

describe('exportToExcel client integration & brand caching', () => {
  beforeEach(() => {
    clearOrgBrandCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fetches /api/org?mode=public once (cached) and downloads branded xlsx with backward-compatible signature', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        name: 'Siam Supply Co.',
        brandingColor: '#7C3AED',
        accentColor: '#F59E0B',
      }),
    });

    const createdLinks: Array<{ attrs: Record<string, string>; clicked: boolean }> = [];
    const createObjectURL = vi.fn(() => 'blob:mock-excel-url');
    const revokeObjectURL = vi.fn();
    let capturedBlob: Blob | null = null;

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {});
    vi.stubGlobal('URL', {
      createObjectURL: (blob: Blob) => {
        capturedBlob = blob;
        return createObjectURL();
      },
      revokeObjectURL,
    });
    vi.stubGlobal('document', {
      createElement: () => {
        const el = {
          attrs: {} as Record<string, string>,
          clicked: false,
          setAttribute(k: string, v: string) {
            this.attrs[k] = v;
          },
          click() {
            this.clicked = true;
          },
        };
        createdLinks.push(el);
        return el;
      },
      body: {
        appendChild: vi.fn(),
        removeChild: vi.fn(),
      },
    });

    const rows = [
      { เลขที่ออเดอร์: 'ORD-101', จำนวนชิ้นรวม: 5 },
      { เลขที่ออเดอร์: 'ORD-102', จำนวนชิ้นรวม: 7 },
    ];

    await exportToExcel(rows, 'ออเดอร์ขาออก_2026-12-04', 'Orders');
    await exportToExcel(rows, 'ออเดอร์ขาออก_2026-12-05', 'Orders');

    // Client cache ensures /api/org?mode=public is fetched only once across consecutive exports
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/org?mode=public', { cache: 'no-store' });

    expect(createdLinks).toHaveLength(2);
    expect(createdLinks[0].clicked).toBe(true);
    expect(createdLinks[0].attrs.download).toBe('ออเดอร์ขาออก_2026-12-04.xlsx');

    expect(capturedBlob).not.toBeNull();
    const arrayBuffer = await capturedBlob!.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);
    const ws = wb.getWorksheet('Orders');
    expect(ws).toBeDefined();
    expect(String(ws!.getCell('A1').value)).toContain('Siam Supply Co.');
    expect(ws!.getCell('A1').fill).toMatchObject({
      fgColor: { argb: 'FF7C3AED' },
    });
    expect(ws!.getCell('B7').formula).toBe('SUM(B5:B6)');
    expect(ws!.getCell('B7').result).toBe(12);
  });
});
