export const WMS_BRANCH_STORAGE_KEY = 'wms_selected_branch';
export const WMS_BRANCH_COOKIE = 'wms_branch_id';
export const WMS_BRANCH_EVENT = 'wms-branch-changed';
export const DEFAULT_BRANCH_CODE = (process.env.NEXT_PUBLIC_DEFAULT_BRANCH_CODE || 'URT').trim() || 'URT';

export function readBranchCookie(): string {
  if (typeof document === 'undefined') return '';
  try {
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const key = part.slice(0, idx).trim();
      if (key === WMS_BRANCH_COOKIE) {
        return decodeURIComponent(part.slice(idx + 1).trim()).trim();
      }
    }
  } catch {
    // ignore cookie parse error
  }
  return '';
}

export function getClientBranchId(urlBranch?: string | null): string {
  const fromArg = (urlBranch || '').trim();
  if (fromArg) return fromArg;

  if (typeof window !== 'undefined') {
    try {
      const fromUrl = new URLSearchParams(window.location.search).get('branchId')?.trim();
      if (fromUrl) return fromUrl;
    } catch {
      // ignore
    }
    try {
      const fromStorage = localStorage.getItem(WMS_BRANCH_STORAGE_KEY)?.trim();
      if (fromStorage) return fromStorage;
    } catch {
      // ignore
    }
    const fromCookie = readBranchCookie();
    if (fromCookie) return fromCookie;
  }

  return DEFAULT_BRANCH_CODE;
}

export function persistClientBranch(branchId: string, emitEvent = true): void {
  const clean = (branchId || '').trim();
  if (!clean || typeof window === 'undefined') return;

  try {
    localStorage.setItem(WMS_BRANCH_STORAGE_KEY, clean);
  } catch {
    // ignore storage error
  }

  try {
    document.cookie = `${WMS_BRANCH_COOKIE}=${encodeURIComponent(clean)}; path=/; max-age=2592000; SameSite=Lax`;
  } catch {
    // ignore cookie error
  }

  if (emitEvent) {
    try {
      window.dispatchEvent(new CustomEvent(WMS_BRANCH_EVENT, { detail: { branchId: clean } }));
    } catch {
      // ignore event dispatch error
    }
  }
}

export function appendBranchToHref(href: string, branchId?: string | null): string {
  const cleanBranch = (branchId || '').trim();
  if (!href || !cleanBranch) return href;
  if (href.startsWith('#') || /^[a-z]+:/i.test(href)) return href;
  if (/[?&]branchId=/.test(href)) return href;

  const hashIdx = href.indexOf('#');
  const base = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
  const hash = hashIdx >= 0 ? href.slice(hashIdx) : '';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}branchId=${encodeURIComponent(cleanBranch)}${hash}`;
}
