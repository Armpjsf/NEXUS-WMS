import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/apiAuth';
import { getDocumentShellSnapshot, type IssuedDocumentType } from '@/lib/issuedSnapshots';

export const dynamic = 'force-dynamic';

const TYPES = new Set<IssuedDocumentType>(['DELIVERY_NOTE', 'COD_RECEIPT', 'PURCHASE_ORDER']);

// The issuer profile frozen when a document was issued (CLAUDE.md §6.4), shaped
// for <DocumentShell issuedSnapshot>. { snapshot: null } = not issued yet / legacy
// document → the print page falls back to the live /api/org profile.
export async function GET(request: Request) {
  const guard = await requireAuth();
  if (guard.error) return guard.error;
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type') as IssuedDocumentType | null;
  const id = searchParams.get('id');
  if (!type || !TYPES.has(type) || !id) {
    return NextResponse.json({ error: 'ต้องระบุ type และ id' }, { status: 400 });
  }
  const snapshot = await getDocumentShellSnapshot(guard.user.orgId, type, id);
  return NextResponse.json({ snapshot: snapshot || null });
}
