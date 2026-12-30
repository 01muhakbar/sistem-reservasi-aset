import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { PRIVATE_PROPOSALS_DIR } from '../config/env';

/**
 * Validates that an uploaded buffer actually begins with the %PDF- magic header.
 */
export function isValidPdfBuffer(buffer: Buffer | undefined | null): boolean {
  if (!buffer || buffer.length < 5) return false;
  return (
    buffer[0] === 0x25 && // %
    buffer[1] === 0x50 && // P
    buffer[2] === 0x44 && // D
    buffer[3] === 0x46 && // F
    buffer[4] === 0x2d    // -
  );
}

/**
 * Stores an uploaded proposal/recommendation PDF in MySQL (`BookingDocuments`)
 * so files persist safely across container redeploys.
 */
export async function storeProposalDocInDb(
  prismaClient: PrismaClient,
  params: {
    buffer: Buffer;
    originalName: string;
    uploadedBy?: string | null;
  }
): Promise<{ storageKey: string; filename: string }> {
  const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
  const sanitizedBase = (params.originalName || 'dokumen.pdf')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  const ensuredPdfName = sanitizedBase.toLowerCase().endsWith('.pdf')
    ? sanitizedBase
    : `${sanitizedBase}.pdf`;
  const filename = `${uniqueSuffix}-${ensuredPdfName}`;
  const storageKey = `private/proposals/${filename}`;

  await prismaClient.bookingDocuments.create({
    data: {
      storage_key: storageKey,
      original_name: ensuredPdfName.slice(0, 190),
      mime_type: 'application/pdf',
      size_bytes: params.buffer.length,
      content_base64: params.buffer.toString('base64'),
      uploaded_by: params.uploadedBy || null,
    },
  });

  return { storageKey, filename };
}

/**
 * Looks up a stored booking PDF from MySQL by its exact storage key or filename fallback.
 */
export async function getProposalDocFromDb(
  prismaClient: PrismaClient,
  rawDocRef: string
): Promise<{ buffer: Buffer; mimeType: string; filename: string } | null> {
  const trimmed = rawDocRef.trim();
  const safeFilename = path.basename(trimmed);
  const normalizedKey = `private/proposals/${safeFilename}`;

  const doc = await prismaClient.bookingDocuments.findFirst({
    where: {
      OR: [
        { storage_key: trimmed },
        { storage_key: normalizedKey },
      ],
    },
    select: {
      original_name: true,
      mime_type: true,
      content_base64: true,
    },
  });

  if (!doc?.content_base64) return null;

  return {
    buffer: Buffer.from(doc.content_base64, 'base64'),
    mimeType: doc.mime_type || 'application/pdf',
    filename: doc.original_name || safeFilename,
  };
}

/**
 * Deletes uploaded proposal/recommendation files from both MySQL (`BookingDocuments`)
 * and legacy `PRIVATE_PROPOSALS_DIR` if no Bookings row references them.
 */
export async function deleteUnreferencedProposalDocs(
  prismaClient: PrismaClient,
  docRefs: Array<string | null | undefined>
): Promise<void> {
  for (const ref of docRefs) {
    if (!ref || !ref.startsWith('private/proposals/')) continue;
    const safeName = path.basename(ref);
    if (!safeName) continue;

    try {
      const stillReferenced = await prismaClient.bookings.count({
        where: {
          OR: [
            { document_url: ref },
            { recommendation_letter_url: ref },
          ],
        },
      });
      if (stillReferenced > 0) continue;

      await prismaClient.bookingDocuments.deleteMany({
        where: {
          OR: [
            { storage_key: ref },
            { storage_key: `private/proposals/${safeName}` },
          ],
        },
      });

      const fullPath = path.join(PRIVATE_PROPOSALS_DIR, safeName);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // Ignore non-critical cleanup errors
    }
  }
}

/**
 * Removes orphaned rows from `BookingDocuments` that are older than 60 minutes
 * and not referenced by any row in `Bookings`.
 */
export async function sweepOrphanedProposalDocsInDb(prismaClient: PrismaClient): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - 60 * 60 * 1000);
    const oldDocs = await prismaClient.bookingDocuments.findMany({
      where: { created_at: { lt: cutoff } },
      select: { id: true, storage_key: true },
    });
    if (oldDocs.length === 0) return 0;

    const activeBookings = await prismaClient.bookings.findMany({
      where: {
        OR: [
          { document_url: { not: null } },
          { recommendation_letter_url: { not: null } },
        ],
      },
      select: { document_url: true, recommendation_letter_url: true },
    });

    const referencedKeys = new Set<string>();
    for (const b of activeBookings) {
      if (b.document_url) {
        referencedKeys.add(b.document_url);
        referencedKeys.add(`private/proposals/${path.basename(b.document_url)}`);
      }
      if (b.recommendation_letter_url) {
        referencedKeys.add(b.recommendation_letter_url);
        referencedKeys.add(`private/proposals/${path.basename(b.recommendation_letter_url)}`);
      }
    }

    const orphanIds = oldDocs
      .filter((d) => !referencedKeys.has(d.storage_key))
      .map((d) => d.id);

    if (orphanIds.length === 0) return 0;

    const deleted = await prismaClient.bookingDocuments.deleteMany({
      where: { id: { in: orphanIds } },
    });
    return deleted.count;
  } catch (err) {
    console.error('[Proposal DB GC] Error sweeping orphaned DB documents:', err);
    return 0;
  }
}
