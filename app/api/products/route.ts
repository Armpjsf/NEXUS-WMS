import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { mapProductRows, mapProductRow, createOrUpdateProductWithQuota } from '@/lib/data/products';
import { getCurrentOrgId } from '@/lib/orgContext';
import { requireManagement } from '@/lib/apiAuth';
import { EntitlementError } from '@/lib/entitlements';
import { resetBinsBulk } from '@/lib/stockLocations';
import { fetchAllRows } from '@/lib/data/fetchAll';
import { getReservedMap } from '@/lib/reservations';
import { errorMessage } from '@/lib/errors';
import { resolveBranchFromRequest, getBranchStockSnapshot } from '@/lib/branches';

export async function GET(request: Request) {
  try {
    const orgId = await getCurrentOrgId();
    const { searchParams } = new URL(request.url);
    const scope = searchParams.get('scope');
    const branch = await resolveBranchFromRequest(request, orgId);
    const isScopedNonUrt = Boolean(branch.branchCode && branch.branchCode !== 'ALL' && !branch.isDefaultUrt);

    if (isScopedNonUrt) {
      const [products, snapshot] = await Promise.all([
        fetchAllRows((f, t) => supabase.from('products').select('*')
          .eq('org_id', orgId).order('created_at', { ascending: false }).range(f, t)),
        branch.branchUuid
          ? getBranchStockSnapshot(orgId, branch.branchUuid)
          : Promise.resolve(null),
      ]);

      const mapped = mapProductRows(products);
      if (scope === 'catalog') {
        return NextResponse.json(mapped.map(p => {
          const entry = snapshot?.bySku.get(p.id);
          const stock = entry ? entry.qty : 0;
          const reserved = entry ? entry.allocated : 0;
          return {
            ...p,
            stock,
            reserved,
            available: stock - reserved,
            location: entry?.location || p.location,
          };
        }));
      }

      if (!snapshot) {
        return NextResponse.json([]);
      }

      const byId = new Map(mapped.map(p => [p.id, p]));
      const branchProducts = [];
      for (const [sku, entry] of snapshot.bySku.entries()) {
        const base = byId.get(sku);
        if (base) {
          branchProducts.push({
            ...base,
            stock: entry.qty,
            reserved: entry.allocated,
            available: entry.qty - entry.allocated,
            location: entry.location || base.location,
          });
        } else {
          branchProducts.push({
            id: sku,
            name: sku,
            category: 'General',
            stock: entry.qty,
            price: 0,
            reserved: entry.allocated,
            available: entry.qty - entry.allocated,
            unit: 'pcs',
            image: '',
            status: 'ACTIVE',
            minStock: 5,
            location: entry.location || 'Unassigned',
            owner: '',
          });
        }
      }

      return NextResponse.json(branchProducts);
    }

    // Page past Supabase's 1000-row cap (a bare select silently truncated the list).
    const [products, reserved] = await Promise.all([
      fetchAllRows((f, t) => supabase.from('products').select('*')
        .eq('org_id', orgId).order('created_at', { ascending: false }).range(f, t)),
      getReservedMap(orgId),
    ]);

    // Stock is deducted at SHIPPED; until then open orders hold a reservation.
    // Expose it so screens can show on-hand vs reserved vs available.
    return NextResponse.json(mapProductRows(products).map(p => {
      const r = reserved[p.id] || 0;
      return { ...p, reserved: r, available: p.stock - r };
    }));
  } catch (error) {
    console.error('API GET Products Error:', error);
    return NextResponse.json({ error: errorMessage(error) || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { name, sku, category, stock, minStock, min_stock, unit, price, cost, location, barcode, image_url, image } = body;

    if (!name) {
      return NextResponse.json({ error: 'Product Name is required' }, { status: 400 });
    }

    const itemSku = sku || name;
    const orgId = await getCurrentOrgId();

    const { data, error } = await createOrUpdateProductWithQuota(orgId, {
        sku: itemSku,
        name,
        category: category || 'General',
        stock: Number(stock || 0),
        min_stock: Number(min_stock || minStock || 5),
        unit: unit || 'pcs',
        price: Number(price || 0),
        ...(Number(cost) > 0 ? { cost_price: Number(cost) } : {}),
        location: location || 'Unassigned',
        barcode: barcode || null,
        image_url: image_url || image || null,
        updated_at: new Date().toISOString(),
      });

    if (error) {
      console.error('Supabase Add Product Error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Keep the multi-bin ledger in sync with this absolute stock value:
    // one bin at the declared location = the declared stock.
    try {
      await resetBinsBulk(orgId, [{ sku: itemSku, binCode: location || 'UNASSIGNED', quantity: Number(stock || 0) }]);
    } catch (e) {
      console.warn('Product create/edit: bin resync failed', e);
    }

    return NextResponse.json({ success: true, product: data?.[0] ? mapProductRow(data[0]) : null });
  } catch (error) {
    if (error instanceof EntitlementError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error('API POST Product Error:', error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const guard = await requireManagement();
    if (guard.error) return guard.error;

    const body = await request.json();
    const { sku, id, updates } = body;

    const targetSku = sku || updates?.sku;
    const orgId = await getCurrentOrgId();

    const { data, error } = await supabase
      .from('products')
      .update({
        ...updates,
        updated_at: new Date().toISOString(),
      })
      .eq('org_id', orgId)
      .eq(id ? 'id' : 'sku', id || targetSku)
      .select();

    if (error) {
      console.error('Supabase Update Product Error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const updatedRow = data?.[0];
    if (updatedRow && (updates?.stock !== undefined || updates?.location !== undefined)) {
      try {
        await resetBinsBulk(orgId, [{
          sku: updatedRow.sku,
          binCode: updatedRow.location || 'UNASSIGNED',
          quantity: Number(updatedRow.stock || 0),
        }]);
      } catch (e) {
        console.warn('Product PUT: bin resync failed', e);
      }
    }

    return NextResponse.json({ success: true, product: updatedRow ? mapProductRow(updatedRow) : null });
  } catch (error) {
    console.error('API PUT Product Error:', error);
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const guard = await requireManagement();
    if (guard.error) return guard.error;

    const { searchParams } = new URL(request.url);
    const sku = searchParams.get('sku');
    const id = searchParams.get('id');

    if (!sku && !id) {
      return NextResponse.json({ error: 'SKU or ID is required' }, { status: 400 });
    }

    const orgId = await getCurrentOrgId();
    const { error } = await supabase
      .from('products')
      .delete()
      .eq('org_id', orgId)
      .eq(id ? 'id' : 'sku', id || sku);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
