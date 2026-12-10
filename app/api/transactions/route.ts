import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { getCurrentOrgId } from '@/lib/orgContext';
import { errorMessage } from '@/lib/errors';
import { fetchAllRows } from '@/lib/data/fetchAll';
import { resolveBranchFromRequest, getActiveBranchCodes, isTxInBranch } from '@/lib/branches';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = parseInt(searchParams.get('limit') || '200', 10);
    const type = searchParams.get('type');
    const sku = searchParams.get('sku');

    const orgId = await getCurrentOrgId();
    const branch = await resolveBranchFromRequest(request, orgId);

    if (branch.branchCode && branch.branchCode !== 'ALL') {
      const [allRows, allBranchCodes] = await Promise.all([
        fetchAllRows<any>((f, t) => {
          let q = supabase
            .from('stock_transactions')
            .select('*')
            .eq('org_id', orgId)
            .order('created_at', { ascending: false })
            .range(f, t);
          if (type) q = q.eq('type', type);
          if (sku) q = q.eq('sku', sku);
          return q;
        }),
        getActiveBranchCodes(orgId),
      ]);
      const filtered = allRows
        .filter(t => isTxInBranch(t, branch.branchCode!, allBranchCodes))
        .slice(0, limit);
      return NextResponse.json({ transactions: filtered });
    }

    let query = supabase
      .from('stock_transactions')
      .select('*')
      .eq('org_id', orgId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (type) query = query.eq('type', type);
    if (sku) query = query.eq('sku', sku);

    const { data: transactions, error } = await query;

    if (error) {
      console.error('Supabase GET Transactions Error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ transactions: transactions || [] });
  } catch (error) {
    console.error('API GET Transactions Error:', error);
    return NextResponse.json({ error: errorMessage(error) || 'Internal Server Error' }, { status: 500 });
  }
}
