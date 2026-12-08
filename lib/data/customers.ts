// Customer data layer (buyers, delivery destinations).
// Scoped by organization for multi-tenancy.

import { supabase, getServiceSupabase } from '@/lib/supabase';
import { getCurrentOrgId } from '@/lib/orgContext';
import { nextMasterCode } from '@/lib/docNumber';

export interface Customer {
  id: string;
  orgId: string;
  code: string;
  name: string;
  taxId: string;
  branchNumber: string;
  phone: string;
  email: string;
  address: string;
  postalCode: string;
  defaultCarrier: string;
  contactPerson: string;
  paymentTerm: string;
  notes: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export function mapCustomer(r: any): Customer {
  return {
    id: r.id,
    orgId: r.org_id || '',
    code: r.code || '',
    name: r.name || '',
    taxId: r.tax_id || '',
    branchNumber: r.branch_number || '00000',
    phone: r.phone || '',
    email: r.email || '',
    address: r.address || '',
    postalCode: r.postal_code || '',
    defaultCarrier: r.default_carrier || '',
    contactPerson: r.contact_person || '',
    paymentTerm: r.payment_term || 'CASH',
    notes: r.notes || '',
    status: r.status || 'ACTIVE',
    createdAt: r.created_at || '',
    updatedAt: r.updated_at || '',
  };
}

export async function getCustomers(search?: string): Promise<Customer[]> {
  const orgId = await getCurrentOrgId();
  let q = supabase
    .from('customers')
    .select('*')
    .eq('org_id', orgId)
    .order('created_at', { ascending: false });

  if (search && search.trim()) {
    const s = search.trim();
    q = q.or(`code.ilike.%${s}%,name.ilike.%${s}%,phone.ilike.%${s}%,contact_person.ilike.%${s}%`);
  }

  const { data, error } = await q;
  if (error) {
    console.warn('[customers] list error:', error.message);
    return [];
  }
  return (data || []).map(mapCustomer);
}

export async function getCustomerById(id: string): Promise<Customer | null> {
  const orgId = await getCurrentOrgId();
  const { data, error } = await supabase
    .from('customers')
    .select('*')
    .eq('org_id', orgId)
    .eq('id', id)
    .maybeSingle();

  if (error || !data) return null;
  return mapCustomer(data);
}

export async function createCustomer(input: Partial<Customer>): Promise<Customer | null> {
  const orgId = await getCurrentOrgId();
  const client = getServiceSupabase();

  let code = (input.code || '').trim().toUpperCase();
  if (!code) {
    code = await nextMasterCode('CUST', orgId, { table: 'customers', column: 'code' });
  }

  const row = {
    org_id: orgId,
    code,
    name: input.name || 'ลูกค้าใหม่',
    tax_id: input.taxId || '',
    branch_number: input.branchNumber || '00000',
    phone: input.phone || '',
    email: input.email || '',
    address: input.address || '',
    postal_code: input.postalCode || '',
    default_carrier: input.defaultCarrier || '',
    contact_person: input.contactPerson || '',
    payment_term: input.paymentTerm || 'CASH',
    notes: input.notes || '',
    status: input.status || 'ACTIVE',
  };

  const { data, error } = await client
    .from('customers')
    .insert(row)
    .select()
    .single();

  if (error) {
    console.error('[customers] createCustomer error:', error);
    return null;
  }
  return mapCustomer(data);
}

export async function updateCustomer(id: string, patch: Partial<Customer>): Promise<Customer | null> {
  const orgId = await getCurrentOrgId();
  const client = getServiceSupabase();

  const row: Record<string, any> = { updated_at: new Date().toISOString() };
  if (patch.code !== undefined) row.code = patch.code.trim().toUpperCase();
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.taxId !== undefined) row.tax_id = patch.taxId;
  if (patch.branchNumber !== undefined) row.branch_number = patch.branchNumber;
  if (patch.phone !== undefined) row.phone = patch.phone;
  if (patch.email !== undefined) row.email = patch.email;
  if (patch.address !== undefined) row.address = patch.address;
  if (patch.postalCode !== undefined) row.postal_code = patch.postalCode;
  if (patch.defaultCarrier !== undefined) row.default_carrier = patch.defaultCarrier;
  if (patch.contactPerson !== undefined) row.contact_person = patch.contactPerson;
  if (patch.paymentTerm !== undefined) row.payment_term = patch.paymentTerm;
  if (patch.notes !== undefined) row.notes = patch.notes;
  if (patch.status !== undefined) row.status = patch.status;

  const { data, error } = await client
    .from('customers')
    .update(row)
    .eq('org_id', orgId)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error('[customers] updateCustomer error:', error);
    return null;
  }
  return mapCustomer(data);
}

export async function deleteCustomer(id: string): Promise<{ ok: boolean; error?: string }> {
  const orgId = await getCurrentOrgId();
  const client = getServiceSupabase();
  // .select() so we can tell an actual delete from a no-op (row not found /
  // filtered out by org_id / demo fallback row that was never in the DB).
  const { data, error } = await client
    .from('customers')
    .delete()
    .eq('org_id', orgId)
    .eq('id', id)
    .select('id');

  if (error) {
    console.error('[customers] deleteCustomer error:', error);
    // FK violation → the customer is still referenced by orders/etc.
    if (error.code === '23503') {
      return { ok: false, error: 'ลบไม่ได้ เพราะลูกค้ารายนี้ถูกใช้อยู่ในออเดอร์/เอกสารอื่น — แนะนำเปลี่ยนสถานะเป็น "ปิดใช้งาน" แทน' };
    }
    return { ok: false, error: error.message };
  }
  if (!data || data.length === 0) {
    return { ok: false, error: 'ไม่พบลูกค้ารายนี้ในระบบ (อาจเป็นข้อมูลตัวอย่าง/เดโม ที่ยังไม่ได้บันทึกจริง)' };
  }
  return { ok: true };
}
