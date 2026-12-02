import fs from 'fs';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { PRIVATE_PROPOSALS_DIR } from '../config/env';

/**
 * Deletes uploaded proposal/recommendation files from PRIVATE_PROPOSALS_DIR if no Bookings row references them.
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

      const fullPath = path.join(PRIVATE_PROPOSALS_DIR, safeName);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // Ignore non-critical cleanup errors
    }
  }
}
