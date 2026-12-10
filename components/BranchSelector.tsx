'use client';

import { useState, useEffect, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Store, ChevronDown, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'framer-motion';

import { getApiUrl } from '@/lib/config';
import {
    WMS_BRANCH_STORAGE_KEY,
    DEFAULT_BRANCH_CODE,
    readBranchCookie,
    persistClientBranch,
} from '@/lib/branchClient';

interface BranchConfig {
    id: string;
    name: string;
    spreadsheetId?: string;
    color: string;
}

export default function BranchSelector() {
    const { data: session, status } = useSession();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [isOpen, setIsOpen] = useState(false);
    const [branches, setBranches] = useState<BranchConfig[]>([]);
    const [loading, setLoading] = useState(true);
    const [hydrated, setHydrated] = useState(false);

    // Default Fallback: URT to match TMS Surat Thani
    const defaultCode = DEFAULT_BRANCH_CODE;
    const defaultBranch: BranchConfig = useMemo(() => ({
        id: defaultCode,
        name: defaultCode === 'URT' ? 'สาขาสุราษฎร์ธานี (URT)' : `สาขา (${defaultCode})`,
        color: 'teal',
        spreadsheetId: '',
    }), [defaultCode]);

    const urlBranch = (searchParams.get('branchId') || '').trim();
    const [selectedBranch, setSelectedBranch] = useState<string>(urlBranch || defaultCode);

    // Hydrate selectedBranch from URL -> localStorage -> cookie -> defaultCode
    useEffect(() => {
        if (urlBranch) {
            setSelectedBranch(urlBranch);
            persistClientBranch(urlBranch, false);
            setHydrated(true);
            return;
        }
        let resolved = '';
        try {
            resolved = (localStorage.getItem(WMS_BRANCH_STORAGE_KEY) || '').trim();
        } catch {
            // ignore
        }
        if (!resolved) {
            resolved = readBranchCookie();
        }
        setSelectedBranch(resolved || defaultCode);
        setHydrated(true);
    }, [urlBranch, defaultCode]);

    useEffect(() => {
        if (status === 'loading') return;

        if (!session?.user) {
            setBranches([defaultBranch]);
            setLoading(false);
            return;
        }

        let cancelled = false;
        fetch(getApiUrl('/api/branches'))
            .then(res => {
                if (!res.ok) return [defaultBranch];
                return res.json();
            })
            .then(data => {
                if (cancelled) return;
                if (Array.isArray(data) && data.length > 0) {
                    setBranches(data);
                } else {
                    setBranches([defaultBranch]);
                }
                setLoading(false);
            })
            .catch(() => {
                if (cancelled) return;
                setBranches([defaultBranch]);
                setLoading(false);
            });
        return () => { cancelled = true; };
    }, [session, status, defaultBranch]);

    // Filter Branches based on Permission
    const allowedBranches = session?.user?.allowedBranches || ['*'];

    const visibleBranches = useMemo(() => branches.filter(b => {
        if (allowedBranches.includes('*')) return true;
        return allowedBranches.includes(b.id);
    }), [branches, allowedBranches]);

    const currentBranchId = urlBranch || selectedBranch || defaultCode;
    const currentBranch =
        visibleBranches.find(b => b.id.toUpperCase() === currentBranchId.toUpperCase()) ||
        visibleBranches[0] ||
        defaultBranch;

    // Sync URL + enforce allowedBranches only after both branches and localStorage are ready
    useEffect(() => {
        if (loading || !hydrated || visibleBranches.length === 0) return;

        const matched = visibleBranches.find(
            b => b.id.toUpperCase() === currentBranchId.toUpperCase()
        );

        if (!matched) {
            const firstAllowed = visibleBranches[0];
            if (firstAllowed) {
                setSelectedBranch(firstAllowed.id);
                persistClientBranch(firstAllowed.id, true);
                const params = new URLSearchParams(searchParams.toString());
                params.set('branchId', firstAllowed.id);
                router.replace(`${pathname}?${params.toString()}`);
            }
            return;
        }

        if (!urlBranch) {
            persistClientBranch(matched.id, true);
            const params = new URLSearchParams(searchParams.toString());
            params.set('branchId', matched.id);
            router.replace(`${pathname}?${params.toString()}`);
        } else {
            persistClientBranch(matched.id, false);
        }
    }, [loading, hydrated, visibleBranches, currentBranchId, urlBranch, pathname, router, searchParams]);

    const handleSelect = (branchId: string) => {
        setSelectedBranch(branchId);
        persistClientBranch(branchId, true);
        const params = new URLSearchParams(searchParams.toString());
        params.set('branchId', branchId);
        router.replace(`${pathname}?${params.toString()}`);
        router.refresh();
        setIsOpen(false);
    };

    if (loading) return <div className="w-full h-11 rounded-lg bg-[#1b2027] border border-[#30353d] animate-pulse" />;

    return (
        <div className="relative z-50">
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="w-full flex items-center justify-between p-2.5 bg-[#090f15] border border-[#30353d] rounded-lg hover:border-[#facc15]/60 transition-all shadow-sm group"
            >
                <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-md bg-[#252a32] border border-[#30353d] flex items-center justify-center text-[#facc15] shrink-0">
                        <Store className="w-4 h-4" />
                    </div>
                    <div className="text-left min-w-0 flex-1">
                        <p className="text-[9px] uppercase font-mono text-[#d1c6ab] tracking-wider leading-none mb-1 truncate">
                            ศูนย์กระจายสินค้า / สาขา
                        </p>
                        <p className="text-xs font-bold text-[#dee2ec] line-clamp-1 tracking-tight">
                            {currentBranch.name}
                        </p>
                    </div>
                </div>
                <ChevronDown className={cn("w-4 h-4 text-[#d1c6ab] shrink-0 transition-transform", isOpen && "rotate-180")} />
            </button>

            <AnimatePresence>
                {isOpen && (
                    <>
                        <div
                            className="fixed inset-0 z-40"
                            onClick={() => setIsOpen(false)}
                        />
                        <motion.div
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -5 }}
                            className="absolute top-full left-0 right-0 mt-1.5 bg-[#171c23] rounded-lg shadow-2xl border border-[#30353d] overflow-hidden z-50 max-h-60 overflow-y-auto font-mono text-xs"
                        >
                            {visibleBranches.map((branch) => {
                                const isSelected = currentBranch.id.toUpperCase() === branch.id.toUpperCase();
                                return (
                                    <button
                                        key={branch.id}
                                        onClick={() => handleSelect(branch.id)}
                                        className="w-full flex items-center justify-between p-2.5 hover:bg-[#252a32] transition-colors text-left border-b border-[#30353d]/30"
                                    >
                                        <div className="flex items-center gap-2.5">
                                            <div className={cn(
                                                "w-2 h-2 rounded-full",
                                                isSelected ? "bg-[#facc15]" : "bg-[#4cd7f6]"
                                            )} />
                                            <span className={cn(
                                                "font-semibold transition-colors",
                                                isSelected ? "text-[#facc15]" : "text-[#dee2ec]"
                                            )}>
                                                {branch.name}
                                            </span>
                                        </div>
                                        {isSelected && (
                                            <Check className="w-3.5 h-3.5 text-[#facc15]" />
                                        )}
                                    </button>
                                );
                            })}

                            {/* Quick Link to Manage */}
                            <button
                                onClick={() => {
                                    router.push('/admin/branches');
                                    setIsOpen(false);
                                }}
                                className="w-full p-2 text-[11px] font-bold text-[#facc15] bg-[#252a32] hover:bg-[#30353d] transition-colors text-center border-t border-[#30353d]"
                            >
                                + จัดการสาขา (Manage Branches)
                            </button>
                        </motion.div>
                    </>
                )}
            </AnimatePresence>
        </div>
    );
}
