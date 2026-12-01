import { Prisma, PrismaClient } from '@prisma/client';
import { Request } from 'express';

type PrismaLike = PrismaClient | Prisma.TransactionClient;

interface AuditLogPayload {
  actorId: string;
  action: string;
  targetEntity: string;
  targetId: string;
  oldValue?: Prisma.InputJsonValue;
  newValue?: Prisma.InputJsonValue;
  req?: Request;
}

function getClientIp(req?: Request): string | null {
  if (!req) return null;
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || null;
}

/**
 * Persists a governance audit trail entry inside the given Prisma client or transaction.
 */
export async function recordAuditLog(db: PrismaLike, payload: AuditLogPayload): Promise<void> {
  const userAgent = payload.req?.headers['user-agent'];

  await db.auditLog.create({
    data: {
      actor_id: payload.actorId,
      action: payload.action,
      target_entity: payload.targetEntity,
      target_id: payload.targetId,
      old_value: payload.oldValue,
      new_value: payload.newValue,
      ip_address: getClientIp(payload.req),
      user_agent: typeof userAgent === 'string' ? userAgent.slice(0, 500) : null,
    },
  });
}
