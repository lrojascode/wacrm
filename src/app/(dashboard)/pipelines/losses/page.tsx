'use client';

import { Suspense } from 'react';
import { RequireWorkspacePermission } from '@/components/auth/require-workspace-permission';
import { LossesView } from '@/components/losses/losses-view';

// `useSearchParams` necesita un límite de Suspense (docs de Next 16:
// 01-app/03-api-reference/04-functions/use-search-params.md).
export default function LossesPage() {
  return (
    <RequireWorkspacePermission permission="pipeline.read">
      <RequireWorkspacePermission permission="reports.read">
        <Suspense fallback={null}>
          <LossesView />
        </Suspense>
      </RequireWorkspacePermission>
    </RequireWorkspacePermission>
  );
}
