// Branded Executive Excel (.xlsx) using ExcelJS + CSV export helper.

import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';

export interface BrandedExcelColumn {
  key: string;
  header?: string;
  width?: number;
  numFmt?: string;
  align?: 'left' | 'center' | 'right';
  sum?: boolean;
}

export interface BrandedExcelOptions {
  title?: string;
  subtitle?: string;
  sheetName?: string;
  rows: Record<string, unknown>[];
  columns?: Array<string | BrandedExcelColumn>;
  brandName?: string;
  primaryColor?: string;
  accentColor?: string;
  sumColumns?: string[];
  generatedAt?: Date;
}

export type ExportExcelOptions = Partial<Omit<BrandedExcelOptions, 'rows'>>;

interface OrgBrandCacheEntry {
  name: string;
  brandingColor: string;
  accentColor: string;
  fetchedAt: number;
}

const DEFAULT_BRAND_NAME = 'NEXUS WMS';
const DEFAULT_PRIMARY_HEX = '#1E3A8A';
const DEFAULT_ACCENT_HEX = '#0EA5E9';
const DARK_HEADER_ARGB = 'FF0F172A';
const ZEBRA_ODD_ARGB = 'FFF8FAFC';
const WHITE_ARGB = 'FFFFFFFF';
const BORDER_LIGHT_ARGB = 'FFE2E8F0';
const BORDER_HEADER_SIDE_ARGB = 'FF334155';
const META_BORDER_ARGB = 'FFCBD5E1';
const TEXT_DARK_ARGB = 'FF0F172A';
const TEXT_MUTED_ARGB = 'FF334155';
const BRAND_CACHE_TTL_MS = 60_000;

let cachedOrgBrand: OrgBrandCacheEntry | null = null;
let inflightOrgBrandPromise: Promise<OrgBrandCacheEntry> | null = null;

export function clearOrgBrandCache(): void {
  cachedOrgBrand = null;
  inflightOrgBrandPromise = null;
}

function normalizeHex(hex: string | undefined, fallback: string): string {
  const raw = (hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return raw.toUpperCase();
  }
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return raw
      .split('')
      .map((ch) => ch + ch)
      .join('')
      .toUpperCase();
  }
  return fallback.replace(/^#/, '').toUpperCase();
}

function hexToArgb(hex: string | undefined, fallback: string): string {
  return `FF${normalizeHex(hex, fallback)}`;
}

function mixWithWhiteArgb(hex: string | undefined, fallback: string, whiteRatio = 0.88): string {
  const norm = normalizeHex(hex, fallback);
  const r = parseInt(norm.slice(0, 2), 16);
  const g = parseInt(norm.slice(2, 4), 16);
  const b = parseInt(norm.slice(4, 6), 16);
  const mix = (channel: number) =>
    Math.min(255, Math.max(0, Math.round(channel * (1 - whiteRatio) + 255 * whiteRatio)));
  const toHex = (v: number) => v.toString(16).padStart(2, '0').toUpperCase();
  return `FF${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`;
}

function sanitizeSheetName(name?: string): string {
  const cleaned = (name || 'Report')
    .replace(/[\[\]\*\?\/\\:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || 'Report';
}

function columnIndexToLetter(index1Based: number): string {
  let n = index1Based;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function visualTextLength(text: string): number {
  // Strip Thai combining vowel/tone marks that do not occupy horizontal width
  return text.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '').length;
}

function deriveTitleFromFileName(fileName: string, sheetName?: string): string {
  const stripped = fileName
    .replace(/\.xlsx$/i, '')
    .replace(/_\d{4}-\d{2}-\d{2}$/, '')
    .replace(/_/g, ' ')
    .trim();
  return stripped || sheetName || 'รายงานข้อมูล';
}

function isCurrencyLikeColumn(keyOrHeader: string): boolean {
  return /(บาท|ราคา|มูลค่า|ทุน|ยอดเงิน|ยอดรวม|ค่าขนส่ง|price|cost|amount|value|total|freight|thb|usd)/i.test(
    keyOrHeader
  );
}

function isNonSummableNumericColumn(keyOrHeader: string): boolean {
  return (
    /^(#|no\.?|index|id|ลำดับ|ปี|year|lat|lng|zip|postal)$/i.test(keyOrHeader.trim()) ||
    /(เปอร์เซ็นต์|percent|%|อัตรา|ratio|rate|วัน|days)/i.test(keyOrHeader)
  );
}

interface ResolvedColumn {
  key: string;
  header: string;
  width?: number;
  numFmt?: string;
  align?: 'left' | 'center' | 'right';
  sum?: boolean;
  isNumeric: boolean;
  effectiveNumFmt?: string;
  shouldSum: boolean;
}

function resolveColumns(
  rows: Record<string, unknown>[],
  inputColumns?: Array<string | BrandedExcelColumn>,
  sumColumns?: string[]
): ResolvedColumn[] {
  let baseCols: BrandedExcelColumn[];
  if (inputColumns && inputColumns.length > 0) {
    baseCols = inputColumns.map((col) =>
      typeof col === 'string' ? { key: col, header: col } : { ...col, header: col.header ?? col.key }
    );
  } else {
    const keySet = new Set<string>();
    for (const row of rows) {
      if (row && typeof row === 'object') {
        for (const k of Object.keys(row)) {
          keySet.add(k);
        }
      }
    }
    if (keySet.size === 0) {
      keySet.add('ข้อมูล');
    }
    baseCols = Array.from(keySet).map((key) => ({ key, header: key }));
  }

  const explicitSumSet =
    sumColumns !== undefined ? new Set(sumColumns.map((s) => s.trim())) : null;
  const hasPerColSum = baseCols.some((c) => c.sum !== undefined);

  return baseCols.map((col) => {
    const header = col.header ?? col.key;
    let numericCount = 0;
    let nonNumericCount = 0;
    let hasDecimal = false;

    for (const row of rows) {
      const v = row?.[col.key];
      if (v === undefined || v === null || v === '') continue;
      if (typeof v === 'number' && Number.isFinite(v)) {
        numericCount++;
        if (!Number.isInteger(v)) hasDecimal = true;
      } else {
        nonNumericCount++;
      }
    }

    const isNumeric = numericCount > 0 && nonNumericCount === 0;
    const effectiveNumFmt =
      col.numFmt ??
      (isNumeric
        ? hasDecimal || isCurrencyLikeColumn(`${col.key} ${header}`)
          ? '#,##0.00'
          : '#,##0'
        : undefined);

    let shouldSum = false;
    if (explicitSumSet !== null) {
      shouldSum = explicitSumSet.has(col.key) || explicitSumSet.has(header);
    } else if (hasPerColSum) {
      shouldSum = Boolean(col.sum);
    } else {
      shouldSum = isNumeric && !isNonSummableNumericColumn(`${col.key} ${header}`);
    }

    return {
      ...col,
      header,
      isNumeric,
      effectiveNumFmt,
      shouldSum,
    };
  });
}

function formatThaiTimestamp(date: Date): string {
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Generates a styled executive Excel (.xlsx) workbook buffer using ExcelJS.
 * Safe to run in both browser clients and Node.js test environments.
 */
export async function createBrandedExcelBuffer(
  options: BrandedExcelOptions
): Promise<ArrayBuffer> {
  const {
    title = 'รายงานข้อมูล',
    subtitle,
    sheetName,
    rows = [],
    columns,
    brandName = DEFAULT_BRAND_NAME,
    primaryColor = DEFAULT_PRIMARY_HEX,
    accentColor = DEFAULT_ACCENT_HEX,
    sumColumns,
    generatedAt,
  } = options;

  const resolvedCols = resolveColumns(rows, columns, sumColumns);
  const colCount = resolvedCols.length;
  const primaryArgb = hexToArgb(primaryColor, DEFAULT_PRIMARY_HEX);
  const accentArgb = hexToArgb(accentColor, DEFAULT_ACCENT_HEX);
  const metaBgArgb = mixWithWhiteArgb(primaryColor, DEFAULT_PRIMARY_HEX, 0.89);
  const summaryBgArgb = mixWithWhiteArgb(primaryColor, DEFAULT_PRIMARY_HEX, 0.84);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = brandName;
  workbook.created = generatedAt ?? new Date();

  const HEADER_ROW = 4;
  const DATA_START_ROW = 5;
  const lastDataRow = rows.length > 0 ? DATA_START_ROW + rows.length - 1 : HEADER_ROW;

  const ws = workbook.addWorksheet(sanitizeSheetName(sheetName), {
    views: [{ state: 'frozen', ySplit: HEADER_ROW, activeCell: `A${DATA_START_ROW}` }],
    pageSetup: {
      orientation: colCount > 6 ? 'landscape' : 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
    },
  });

  // Row 1-2: Executive Title Banner
  ws.mergeCells(1, 1, 2, colCount);
  const bannerCell = ws.getCell(1, 1);
  const cleanBrand = brandName.trim();
  const cleanTitle = title.trim();
  bannerCell.value =
    cleanBrand && cleanTitle && !cleanTitle.startsWith(cleanBrand)
      ? `${cleanBrand}  |  ${cleanTitle}`
      : cleanTitle || cleanBrand || 'Executive Report';
  bannerCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: primaryArgb },
  };
  bannerCell.font = {
    name: 'Sarabun',
    size: 14,
    bold: true,
    color: { argb: WHITE_ARGB },
  };
  bannerCell.alignment = {
    vertical: 'middle',
    horizontal: 'left',
    indent: 1,
    wrapText: true,
  };
  bannerCell.border = {
    bottom: { style: 'medium', color: { argb: accentArgb } },
  };
  ws.getRow(1).height = 24;
  ws.getRow(2).height = 24;

  // Row 3: Metadata Strip
  ws.mergeCells(3, 1, 3, colCount);
  const metaCell = ws.getCell(3, 1);
  const thaiDate = formatThaiTimestamp(generatedAt ?? new Date());
  const metaParts = [
    `ออกรายงาน: ${thaiDate} น.`,
    `จำนวน ${rows.length.toLocaleString('en-US')} รายการ`,
  ];
  if (subtitle?.trim()) {
    metaParts.push(subtitle.trim());
  }
  metaCell.value = metaParts.join('   •   ');
  metaCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: metaBgArgb },
  };
  metaCell.font = {
    name: 'Sarabun',
    size: 10,
    color: { argb: TEXT_MUTED_ARGB },
  };
  metaCell.alignment = {
    vertical: 'middle',
    horizontal: 'left',
    indent: 1,
    wrapText: true,
  };
  metaCell.border = {
    bottom: { style: 'thin', color: { argb: META_BORDER_ARGB } },
  };
  ws.getRow(3).height = 22;

  // Row 4: Dark Header Row + Auto-Filter
  const headerRow = ws.getRow(HEADER_ROW);
  headerRow.height = 26;
  resolvedCols.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: DARK_HEADER_ARGB },
    };
    cell.font = {
      name: 'Sarabun',
      size: 11,
      bold: true,
      color: { argb: WHITE_ARGB },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: col.align ?? (col.isNumeric ? 'right' : 'left'),
      wrapText: true,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: DARK_HEADER_ARGB } },
      bottom: { style: 'medium', color: { argb: accentArgb } },
      left: { style: 'thin', color: { argb: BORDER_HEADER_SIDE_ARGB } },
      right: { style: 'thin', color: { argb: BORDER_HEADER_SIDE_ARGB } },
    };
  });

  ws.autoFilter = {
    from: { row: HEADER_ROW, column: 1 },
    to: { row: lastDataRow, column: colCount },
  };

  // Track max display width per column for auto-fit
  const maxLengths = resolvedCols.map((col) => visualTextLength(col.header) + 5);

  // Data Rows
  rows.forEach((rowObj, rowIndex) => {
    const excelRow = ws.getRow(DATA_START_ROW + rowIndex);
    excelRow.height = 21;
    const rowFillArgb = rowIndex % 2 === 0 ? WHITE_ARGB : ZEBRA_ODD_ARGB;

    resolvedCols.forEach((col, colIndex) => {
      const cell = excelRow.getCell(colIndex + 1);
      const rawVal = rowObj?.[col.key];

      let displayStr = '';
      if (rawVal === undefined || rawVal === null) {
        cell.value = '';
      } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
        cell.value = rawVal;
        displayStr = rawVal.toLocaleString('en-US', {
          minimumFractionDigits: col.effectiveNumFmt?.includes('.00') ? 2 : 0,
          maximumFractionDigits: 2,
        });
      } else if (rawVal instanceof Date) {
        cell.value = rawVal;
        cell.numFmt = col.numFmt ?? 'yyyy-mm-dd';
        displayStr = rawVal.toISOString().slice(0, 10);
      } else if (typeof rawVal === 'object') {
        const serialized = JSON.stringify(rawVal);
        cell.value = serialized;
        displayStr = serialized;
      } else {
        cell.value = String(rawVal);
        displayStr = String(rawVal);
      }

      if (col.effectiveNumFmt && typeof rawVal === 'number') {
        cell.numFmt = col.effectiveNumFmt;
      }

      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: rowFillArgb },
      };
      cell.font = {
        name: 'Sarabun',
        size: 10.5,
        color: { argb: TEXT_DARK_ARGB },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal:
          col.align ?? (typeof rawVal === 'number' && Number.isFinite(rawVal) ? 'right' : 'left'),
      };
      cell.border = {
        top: { style: 'thin', color: { argb: BORDER_LIGHT_ARGB } },
        bottom: { style: 'thin', color: { argb: BORDER_LIGHT_ARGB } },
        left: { style: 'thin', color: { argb: BORDER_LIGHT_ARGB } },
        right: { style: 'thin', color: { argb: BORDER_LIGHT_ARGB } },
      };

      const len = visualTextLength(displayStr);
      if (len > maxLengths[colIndex]) {
        maxLengths[colIndex] = len;
      }
    });
  });

  // Summary Footer Row with real Excel =SUM(...) formulas
  const anySumCols = rows.length > 0 && resolvedCols.some((c) => c.shouldSum);
  if (anySumCols) {
    const footerRowNum = DATA_START_ROW + rows.length;
    const footerRow = ws.getRow(footerRowNum);
    footerRow.height = 24;

    const firstNonSumIdx = resolvedCols.findIndex((c) => !c.shouldSum);

    resolvedCols.forEach((col, colIndex) => {
      const cell = footerRow.getCell(colIndex + 1);
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: summaryBgArgb },
      };
      cell.font = {
        name: 'Sarabun',
        size: 11,
        bold: true,
        color: { argb: TEXT_DARK_ARGB },
      };
      cell.border = {
        top: { style: 'medium', color: { argb: primaryArgb } },
        bottom: { style: 'double', color: { argb: primaryArgb } },
        left: { style: 'thin', color: { argb: BORDER_LIGHT_ARGB } },
        right: { style: 'thin', color: { argb: BORDER_LIGHT_ARGB } },
      };

      if (col.shouldSum) {
        const colLetter = columnIndexToLetter(colIndex + 1);
        const total = rows.reduce((acc, r) => {
          const val = r?.[col.key];
          return acc + (typeof val === 'number' && Number.isFinite(val) ? val : 0);
        }, 0);
        cell.value = {
          formula: `SUM(${colLetter}${DATA_START_ROW}:${colLetter}${lastDataRow})`,
          result: total,
        };
        if (col.effectiveNumFmt) {
          cell.numFmt = col.effectiveNumFmt;
        }
        cell.alignment = { vertical: 'middle', horizontal: 'right' };

        const formattedSum = total.toLocaleString('en-US', {
          minimumFractionDigits: col.effectiveNumFmt?.includes('.00') ? 2 : 0,
          maximumFractionDigits: 2,
        });
        if (visualTextLength(formattedSum) > maxLengths[colIndex]) {
          maxLengths[colIndex] = visualTextLength(formattedSum);
        }
      } else if (colIndex === firstNonSumIdx) {
        cell.value = 'รวมทั้งหมด';
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else {
        cell.value = '';
        cell.alignment = { vertical: 'middle', horizontal: col.align ?? 'left' };
      }
    });
  }

  // Auto-fit column widths
  resolvedCols.forEach((col, idx) => {
    const wsCol = ws.getColumn(idx + 1);
    if (col.width !== undefined) {
      wsCol.width = col.width;
    } else {
      const padded = Math.ceil(maxLengths[idx] * 1.12) + 3;
      wsCol.width = Math.min(48, Math.max(12, padded));
    }
  });

  const rawBuffer = await workbook.xlsx.writeBuffer();
  if (rawBuffer instanceof ArrayBuffer) {
    return rawBuffer;
  }
  const view = new Uint8Array(rawBuffer as ArrayLike<number>);
  return view.buffer;
}

async function fetchClientOrgBrand(): Promise<OrgBrandCacheEntry> {
  const now = Date.now();
  if (cachedOrgBrand && now - cachedOrgBrand.fetchedAt < BRAND_CACHE_TTL_MS) {
    return cachedOrgBrand;
  }
  if (inflightOrgBrandPromise) {
    return inflightOrgBrandPromise;
  }

  const fallback: OrgBrandCacheEntry = {
    name: DEFAULT_BRAND_NAME,
    brandingColor: DEFAULT_PRIMARY_HEX,
    accentColor: DEFAULT_ACCENT_HEX,
    fetchedAt: now,
  };

  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return fallback;
  }

  inflightOrgBrandPromise = (async () => {
    try {
      const res = await fetch('/api/org?mode=public', { cache: 'no-store' });
      if (!res.ok) return fallback;
      const json = (await res.json()) as {
        name?: string;
        brandingColor?: string;
        accentColor?: string;
      };
      const entry: OrgBrandCacheEntry = {
        name: json.name?.trim() || DEFAULT_BRAND_NAME,
        brandingColor: json.brandingColor?.trim() || DEFAULT_PRIMARY_HEX,
        accentColor: json.accentColor?.trim() || DEFAULT_ACCENT_HEX,
        fetchedAt: Date.now(),
      };
      cachedOrgBrand = entry;
      return entry;
    } catch {
      return fallback;
    } finally {
      inflightOrgBrandPromise = null;
    }
  })();

  return inflightOrgBrandPromise;
}

/**
 * Exports rows to a styled, branded .xlsx file and triggers browser download.
 * Automatically loads tenant branding from /api/org?mode=public (client-cached).
 */
export async function exportToExcel(
  data: Record<string, unknown>[],
  fileName: string,
  sheetName = 'Data',
  options?: ExportExcelOptions
): Promise<void> {
  if (!data || data.length === 0) {
    if (typeof window !== 'undefined' && typeof alert === 'function') {
      alert('ไม่มีข้อมูลสำหรับส่งออก');
    }
    return;
  }

  const brand = await fetchClientOrgBrand();
  const buffer = await createBrandedExcelBuffer({
    rows: data,
    sheetName: options?.sheetName ?? sheetName,
    title: options?.title ?? deriveTitleFromFileName(fileName, sheetName),
    subtitle: options?.subtitle,
    columns: options?.columns,
    brandName: options?.brandName ?? brand.name,
    primaryColor: options?.primaryColor ?? brand.brandingColor,
    accentColor: options?.accentColor ?? brand.accentColor,
    sumColumns: options?.sumColumns,
    generatedAt: options?.generatedAt,
  });

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  const cleanName = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', cleanName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportToCsv(
  data: Record<string, unknown>[],
  fileName: string
) {
  if (!data || data.length === 0) {
    alert('ไม่มีข้อมูลสำหรับส่งออก');
    return;
  }

  const worksheet = XLSX.utils.json_to_sheet(data);
  const csv = XLSX.utils.sheet_to_csv(worksheet);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
