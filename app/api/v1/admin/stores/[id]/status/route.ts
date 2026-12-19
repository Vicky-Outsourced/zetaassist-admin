import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError, persistStore } from '@/lib/db/store';
import { appendAuditLogEntry } from '@/lib/services/audit';
import {
  syncStoreIsActive,
  validateOperationalStatusTransition,
} from '@/lib/services/store-lifecycle';
import {
  evaluateStoreActivationPrerequisites,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { storeOperationalStatusSchema } from '@/lib/validations/schemas';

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
    const outcome = await runWithStoreTermsCriticalSection(async (db) => {
      const target = db.stores.find((s) => s.id === id);
      if (!target) {
        return { status: 404 as const, body: { error: 'Store not found.' } };
      }

      const transition = validateOperationalStatusTransition(
        target.status,
        parsed.data.status
      );
      if (!transition.valid) {
        return { status: 422 as const, body: { error: transition.error } };
      }

      if (parsed.data.status === 'ACTIVE' && target.status !== 'ACTIVE') {
        const evaluation = evaluateStoreActivationPrerequisites(db, target, {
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

      const now = new Date().toISOString();
      const prevState = {
        status: target.status,
        isActive: target.isActive,
        statusReason: target.statusReason,
      };

      target.status = parsed.data.status;
      target.isActive = syncStoreIsActive(parsed.data.status);
      target.statusReason = parsed.data.reason;
      target.statusUpdatedAt = now;
      target.statusUpdatedBy = auth.admin.id;
      target.updatedAt = now;

      appendAuditLogEntry({
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'STORE_STATUS_CHANGED',
        module: 'Stores',
        recordId: target.code,
        previousValue: prevState,
        updatedValue: {
          status: target.status,
          isActive: target.isActive,
          statusReason: target.statusReason,
        },
        remarks: parsed.data.reason,
      });

      await persistStore();

      const evaluation = evaluateStoreActivationPrerequisites(db, target, {
        mode: 'OPERATIONAL_REACTIVATE',
      });

      return {
        status: 200 as const,
        body: {
          store: target,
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
