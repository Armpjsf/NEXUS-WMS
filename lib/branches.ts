import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getServiceSupabase, supabase } from '@/lib/supabase';
import { countResource } from '@/lib/planLimits';
import { checkAndReserveQuota, releaseQuotaReservation, commitQuotaReservation } from '@/lib/entitlements';
import { WMS_BRANCH_COOKIE } from '@/lib/branchClient';
import { fetchAllRows } from '@/lib/data/fetchAll';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ResolvedBranch {
    branchCode: string | null;
    branchUuid: string | null;
    isDefaultUrt: boolean;
}

export function readBranchFromRequest(request: Request): string | null {
    try {
        const { searchParams } = new URL(request.url);
        const param = searchParams.get('branchId')?.trim();
        if (param) return param;
    } catch {
        // ignore URL parse error
    }

    const cookieHeader = request.headers.get('cookie') || '';
    if (cookieHeader) {
        for (const part of cookieHeader.split(';')) {
            const idx = part.indexOf('=');
            if (idx === -1) continue;
            if (part.slice(0, idx).trim() === WMS_BRANCH_COOKIE) {
                try {
                    const val = decodeURIComponent(part.slice(idx + 1).trim()).trim();
                    if (val) return val;
                } catch {
                    // ignore malformed cookie
                }
            }
        }
    }
    return null;
}

/**
 * Clamp a requested branch code to the user's allowedBranches when restricted.
 * Unrestricted users (missing/empty allowedBranches or containing '*') keep their request.
 */
export function enforceAllowedBranch(
    requestedCode: string | null | undefined,
    allowedBranches?: readonly string[] | null,
): string | null {
    const normalizedReq = requestedCode ? String(requestedCode).trim().toUpperCase() : null;
    if (!Array.isArray(allowedBranches) || allowedBranches.length === 0) {
        return normalizedReq;
    }
    const allowed = allowedBranches
        .map(b => String(b || '').trim().toUpperCase())
        .filter(Boolean);
    if (allowed.length === 0 || allowed.includes('*')) {
        return normalizedReq;
    }
    if (!normalizedReq || normalizedReq === 'ALL' || !allowed.includes(normalizedReq)) {
        return allowed[0];
    }
    return normalizedReq;
}

async function getSessionAllowedBranches(): Promise<string[] | undefined> {
    try {
        const session = await getServerSession(authOptions);
        const user = session?.user as { allowedBranches?: string[] } | undefined;
        return Array.isArray(user?.allowedBranches) ? user.allowedBranches : undefined;
    } catch {
        // Unit tests without a Next.js request context fall back to unrestricted.
        return undefined;
    }
}

async function lookupBranchByCode(orgId: string, code: string): Promise<{ id: string; code: string } | null> {
    const db = getServiceSupabase();
    const { data } = await db
        .from('branches')
        .select('id, code')
        .eq('org_id', orgId)
        .ilike('code', code)
        .maybeSingle();
    return data ? { id: String(data.id), code: String(data.code || code).trim().toUpperCase() } : null;
}

export async function resolveBranchFromRequest(request: Request, orgId: string): Promise<ResolvedBranch> {
    const raw = readBranchFromRequest(request);
    const allowedBranches = await getSessionAllowedBranches();

    if (raw && UUID_RE.test(raw)) {
        const db = getServiceSupabase();
        const { data } = await db
            .from('branches')
            .select('id, code')
            .eq('org_id', orgId)
            .eq('id', raw)
            .maybeSingle();

        const candidateCode = data?.code ? String(data.code).trim().toUpperCase() : raw.trim().toUpperCase();
        const effectiveCode = enforceAllowedBranch(candidateCode, allowedBranches) || candidateCode;

        if (effectiveCode !== candidateCode) {
            const clamped = await lookupBranchByCode(orgId, effectiveCode);
            const resolvedCode = clamped?.code || effectiveCode;
            return {
                branchCode: resolvedCode,
                branchUuid: clamped?.id || null,
                isDefaultUrt: resolvedCode === 'URT',
            };
        }

        return {
            branchCode: candidateCode,
            branchUuid: data?.id || null,
            isDefaultUrt: candidateCode === 'URT',
        };
    }

    const effectiveCode = enforceAllowedBranch(raw, allowedBranches);
    if (!effectiveCode) {
        return { branchCode: null, branchUuid: null, isDefaultUrt: false };
    }
    if (effectiveCode === 'ALL') {
        return { branchCode: 'ALL', branchUuid: null, isDefaultUrt: false };
    }

    const found = await lookupBranchByCode(orgId, effectiveCode);
    const resolvedCode = found?.code || effectiveCode;

    return {
        branchCode: resolvedCode,
        branchUuid: found?.id || null,
        isDefaultUrt: resolvedCode === 'URT',
    };
}

export async function getActiveBranchCodes(orgId: string): Promise<string[]> {
    try {
        const { data } = await supabase
            .from('branches')
            .select('code')
            .eq('org_id', orgId)
            .eq('status', 'ACTIVE');
        const codes = (data || []).map((r: any) => String(r.code || '').trim().toUpperCase()).filter(Boolean);
        return codes.length > 0 ? codes : BRANCHES.map(b => b.id.toUpperCase());
    } catch {
        return BRANCHES.map(b => b.id.toUpperCase());
    }
}

function matchesExplicitBranchCode(loc: string, doc: string, code: string): boolean {
    return (
        loc.startsWith(`${code}-`) ||
        loc === code ||
        doc.includes(`-${code}-`) ||
        doc.startsWith(`${code}-`) ||
        doc.endsWith(`-${code}`)
    );
}

export function isTxInBranch(
    tx: { location?: string | null; doc_ref?: string | null },
    branchCode: string,
    allBranchCodes: string[],
): boolean {
    const code = branchCode.trim().toUpperCase();
    if (!code || code === 'ALL') return true;
    const loc = String(tx.location || '').trim().toUpperCase();
    const doc = String(tx.doc_ref || '').trim().toUpperCase();

    if (matchesExplicitBranchCode(loc, doc, code)) return true;
    if (code === 'URT') {
        const otherCodes = allBranchCodes.filter(c => c && c.toUpperCase() !== 'URT');
        return !otherCodes.some(other => matchesExplicitBranchCode(loc, doc, other.toUpperCase()));
    }
    return false;
}

export interface BranchSkuStock {
    qty: number;
    allocated: number;
    location: string;
}

export interface BranchStockSnapshot {
    bySku: Map<string, BranchSkuStock>;
    binRows: Array<{ sku: string; binCode: string; quantity: number }>;
}

export async function getBranchStockSnapshot(orgId: string, branchUuid: string): Promise<BranchStockSnapshot> {
    const db = getServiceSupabase();
    const [balances, lots] = await Promise.all([
        fetchAllRows((f, t) =>
            db
                .from('inventory_balances')
                .select('sku, qty_on_hand, qty_allocated, location_code')
                .eq('org_id', orgId)
                .eq('branch_id', branchUuid)
                .range(f, t),
        ),
        fetchAllRows((f, t) =>
            db
                .from('product_lots')
                .select('sku, current_qty')
                .eq('org_id', orgId)
                .eq('branch_id', branchUuid)
                .range(f, t),
        ),
    ]);

    const bySku = new Map<string, BranchSkuStock>();
    const binMap = new Map<string, { sku: string; binCode: string; quantity: number }>();

    for (const row of balances || []) {
        const sku = String(row.sku || '').trim();
        if (!sku) continue;
        const qty = Number(row.qty_on_hand || 0);
        const allocated = Number(row.qty_allocated || 0);
        const loc = String(row.location_code || '').trim();

        const cur = bySku.get(sku) || { qty: 0, allocated: 0, location: '' };
        cur.qty += qty;
        cur.allocated += allocated;
        if (!cur.location && loc) cur.location = loc;
        bySku.set(sku, cur);

        if (qty > 0) {
            const binCode = loc || 'UNASSIGNED';
            const binKey = `${sku}\u0000${binCode}`;
            const b = binMap.get(binKey) || { sku, binCode, quantity: 0 };
            b.quantity += qty;
            binMap.set(binKey, b);
        }
    }

    const lotSums = new Map<string, number>();
    for (const lot of lots || []) {
        const sku = String(lot.sku || '').trim();
        if (!sku) continue;
        lotSums.set(sku, (lotSums.get(sku) || 0) + Number(lot.current_qty || 0));
    }

    for (const [sku, lotQty] of lotSums.entries()) {
        if (!bySku.has(sku)) {
            bySku.set(sku, { qty: lotQty, allocated: 0, location: '' });
        }
    }

    return {
        bySku,
        binRows: Array.from(binMap.values()),
    };
}

export interface Branch {
    id: string;
    name: string;
    spreadsheetId: string;
    inventorySpreadsheetId: string;
    color: string;
}

// Mocking Branch 2 with the same sheet ID for testing purposes
// In production, these would be different IDs.
const MAIN_SHEET_ID = process.env.SPREADSHEET_ID || '1Jp9sM6b...'; // Fallback will be handled in googleSheets.ts

export const BRANCHES: Branch[] = [
    {
        id: 'URT',
        name: 'สาขาสุราษฎร์ธานี (URT)',
        spreadsheetId: process.env.SPREADSHEET_ID || '',
        inventorySpreadsheetId: process.env.PRODUCT_SPREADSHEET_ID || process.env.SPREADSHEET_ID || '',
        color: 'teal'
    },
    {
        id: 'PTE',
        name: 'สาขาปทุมธานี (PTE)',
        spreadsheetId: process.env.SPREADSHEET_ID || '',
        inventorySpreadsheetId: process.env.PRODUCT_SPREADSHEET_ID || process.env.SPREADSHEET_ID || '',
        color: 'blue'
    },
    {
        id: 'SKN',
        name: 'สาขาสมุทรสาคร (SKN)',
        spreadsheetId: process.env.SPREADSHEET_ID || '',
        inventorySpreadsheetId: process.env.PRODUCT_SPREADSHEET_ID || process.env.SPREADSHEET_ID || '',
        color: 'emerald'
    },
    {
        id: 'ESA',
        name: 'สาขาระนอง (ESA)',
        spreadsheetId: process.env.SPREADSHEET_ID || '',
        inventorySpreadsheetId: process.env.PRODUCT_SPREADSHEET_ID || process.env.SPREADSHEET_ID || '',
        color: 'amber'
    },
    {
        id: 'CNX',
        name: 'สาขาเชียงใหม่ (CNX)',
        spreadsheetId: process.env.SPREADSHEET_ID || '',
        inventorySpreadsheetId: process.env.PRODUCT_SPREADSHEET_ID || process.env.SPREADSHEET_ID || '',
        color: 'violet'
    }
];

export const getBranch = (id: string) =>
    BRANCHES.find(b => b.id.toLowerCase() === String(id || '').toLowerCase()) || BRANCHES[0];

export async function addBranch(
    orgId: string,
    input: { code: string; name: string; color?: string; warehouseName?: string; pickupAddress?: string; eventId?: string },
): Promise<{ success: boolean; error?: string }> {
    const db = getServiceSupabase();
    const { data: existing } = await db
        .from('branches').select('id').eq('org_id', orgId).eq('code', input.code).maybeSingle();

    const eventId = input.eventId || `wms:branch:${orgId}:${input.code}`;
    let reserved = false;

    if (!existing) {
        const qRes = await checkAndReserveQuota(
            orgId,
            'branches',
            () => countResource(orgId, 'branches', 'branches'),
            { module: 'wms', eventId },
        );
        reserved = qRes.limit >= 0;
    }

    let committed = false;
    try {
        const upsertPayload: Record<string, any> = {
            org_id: orgId,
            code: input.code,
            name: input.name,
            color: input.color || 'slate',
            status: 'ACTIVE',
            warehouse_name: input.warehouseName || input.name,
            pickup_address: input.pickupAddress || '',
        };

        let { error } = await db.from('branches').upsert(
            upsertPayload,
            { onConflict: 'org_id,code' },
        );

        if (error && error.message && (error.message.includes('column') || error.message.includes('does not exist'))) {
            delete upsertPayload.warehouse_name;
            delete upsertPayload.pickup_address;
            const retry = await db.from('branches').upsert(
                upsertPayload,
                { onConflict: 'org_id,code' },
            );
            error = retry.error;
        }

        if (error) {
            return { success: false, error: error.message };
        }
        if (reserved) {
            await commitQuotaReservation(orgId, 'branches', { module: 'wms', eventId });
            committed = true;
        }
        return { success: true };
    } finally {
        if (reserved && !committed) {
            await releaseQuotaReservation(orgId, 'branches', 1, { module: 'wms', eventId }).catch(() => {});
        }
    }
}
