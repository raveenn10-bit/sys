import React, { useState } from 'react';
import type { BranchSummary } from './Layout';

/**
 * The branch a sale, purchase or stock change is saved to. When the top bar shows "All Branches" the user must be able
 * to see and choose it; it is never silently the first branch.
 */
export function useWriteBranch(selectedBranchId: string, branches: BranchSummary[]) {
  const active = branches.filter((b) => Number(b.is_active) === 1);
  const [picked, setPicked] = useState(() => localStorage.getItem('spc_write_branch') || '');
  const branchId = selectedBranchId !== 'ALL' ? selectedBranchId : (active.find((b) => b.id === picked)?.id ?? active[0]?.id ?? '');
  const branchName = branches.find((b) => b.id === branchId);
  const picker = (
    <label className="flex items-center gap-2 min-w-0 max-w-full text-xs font-semibold">
      <span>Branch</span>
      {selectedBranchId === 'ALL' && active.length > 1 ? (
        <select
          aria-label="Branch for this record"
          value={branchId}
          onChange={(e) => {
            setPicked(e.target.value);
            localStorage.setItem('spc_write_branch', e.target.value);
          }}
          className="flex-1 min-w-0 w-full truncate px-3 py-2 rounded-xl border border-gold-500/60 bg-gold-500/10 dark:bg-navy-950 font-bold"
        >
          {active.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code})
            </option>
          ))}
        </select>
      ) : (
        <span className="px-2.5 py-1 rounded-lg bg-gold-500/15 font-bold">{branchName ? `${branchName.name} (${branchName.code})` : ''}</span>
      )}
    </label>
  );
  return { branchId, picker };
}
