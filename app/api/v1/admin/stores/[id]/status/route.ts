import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMeta, mergeEntityMeta } from '@/lib/db/entity-meta';
import { mapPrismaStoreToRecord } from '@/lib/db/mappers';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { validateOperationalStatusTransition } from '@/lib/services/store-lifecycle';
import {
  evaluateStoreActivationPrerequisites,
  loadStoreActivationContextFromPrisma,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { storeOperationalStatusSchema } from '@/lib/validations/schemas';
import type { StoreLifecycleStatus } from '@/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = storeOperationalStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid operational status payload.' },
      { status: 400 }
    );
  }

  try {
    const outcome = await runWithStoreTermsCriticalSection(async (tx) => {
      const targetRow = await tx.store.findUnique({ where: { id } });
      if (!targetRow) {
        return { status: 404 as const, body: { error: 'Store not found.' } };
      }

      const existingMeta = await loadEntityMeta(tx, 'STORE', targetRow.id);
      const target = mapPrismaStoreToRecord(targetRow, [], [], existingMeta);
      const transition = validateOperationalStatusTransition(
        target.status,
        parsed.data.status
      );
      if (!transition.valid) {
        return { status: 422 as const, body: { error: transition.error } };
      }

      const ctx = await loadStoreActivationContextFromPrisma(tx, target.id, {
        preloadedStoreMeta: existingMeta,
      });

      if (parsed.data.status === 'ACTIVE' && target.status !== 'ACTIVE') {
        const evaluation = evaluateStoreActivationPrerequisites(ctx, target, {
          mode: 'OPERATIONAL_REACTIVATE',
        });
        if (!evaluation.readyForActivation) {
          const failedCheck = evaluation.checks.find((c) => !c.passed);
          return {
            status: 422 as const,
            body: {
              error:
                failedCheck?.blockingReasons[0] ||
                failedCheck?.message ||
                'Store does not satisfy reactivation prerequisites.',
              evaluation,
            },
          };
        }
      }

      const now = new Date();
      const prevState = {
        status: target.status,
        isActive: target.isActive,
        statusReason: target.statusReason,
      };

      const updatedRow = await tx.store.update({
        where: { id: target.id },
        data: {
          status: parsed.data.status as StoreLifecycleStatus,
        },
      });
      const nextMeta = await mergeEntityMeta(
        tx,
        'STORE',
        target.id,
        {
          statusReason: parsed.data.reason,
          statusUpdatedAt: now.toISOString(),
          statusUpdatedBy: auth.admin.id,
        },
        existingMeta
      );
      const updated = mapPrismaStoreToRecord(updatedRow, [], [], nextMeta);

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_STATUS_CHANGED',
          module: 'Stores',
          recordId: updated.code,
          previousValue: prevState,
          updatedValue: {
            status: updated.status,
            isActive: updated.isActive,
            statusReason: updated.statusReason,
          },
          remarks: parsed.data.reason,
        },
        tx
      );

      const evaluation = evaluateStoreActivationPrerequisites(ctx, updated, {
        mode: 'OPERATIONAL_REACTIVATE',
      });

      return {
        status: 200 as const,
        body: {
          store: updated,
          evaluation,
        },
      };
    });

    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
