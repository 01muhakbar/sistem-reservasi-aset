import { PrismaClient } from '@prisma/client';

/**
 * Ensures new Inventories metadata columns exist on existing MySQL databases
 * (such as Hostinger production where deploy builds run `prisma generate` without `prisma db push`).
 */
export async function ensureInventoryMetadataSchema(prisma: PrismaClient): Promise<void> {
  try {
    const columns = await prisma.$queryRaw<Array<{ TABLE_NAME: string; COLUMN_NAME: string }>>`
      SELECT TABLE_NAME, COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND LOWER(TABLE_NAME) = 'inventories'
    `;

    if (!columns || columns.length === 0) return;

    const tableName = columns[0].TABLE_NAME;
    const existingCols = new Set(columns.map((c) => c.COLUMN_NAME.toLowerCase()));

    const statements: string[] = [];
    if (!existingCols.has('category')) {
      statements.push(`ADD COLUMN category VARCHAR(64) NOT NULL DEFAULT 'LAINNYA'`);
    }
    if (!existingCols.has('unit')) {
      statements.push(`ADD COLUMN unit VARCHAR(32) NOT NULL DEFAULT 'unit'`);
    }
    if (!existingCols.has('venue_id')) {
      statements.push(`ADD COLUMN venue_id VARCHAR(191) NULL`);
    }
    if (!existingCols.has('maintenance_notes')) {
      statements.push(`ADD COLUMN maintenance_notes TEXT NULL`);
    }

    if (statements.length > 0) {
      await prisma.$executeRawUnsafe(`ALTER TABLE \`${tableName}\` ${statements.join(', ')}`);
      console.log(`[schemaSync] Added missing columns to ${tableName}: ${statements.length}`);
    }
  } catch (err: any) {
    console.warn('[schemaSync] Could not verify Inventories columns:', err?.message || err);
  }
}

/**
 * Ensures Notifications.role_target ENUM includes IT_ADMIN and AUDITOR in existing MySQL databases.
 */
export async function ensureNotificationRoleTargetSchema(prisma: PrismaClient): Promise<void> {
  try {
    const columns = await prisma.$queryRaw<Array<{ TABLE_NAME: string; COLUMN_TYPE: string }>>`
      SELECT TABLE_NAME, COLUMN_TYPE
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND LOWER(TABLE_NAME) = 'notifications'
        AND LOWER(COLUMN_NAME) = 'role_target'
    `;

    if (!columns || columns.length === 0) return;

    const { TABLE_NAME: tableName, COLUMN_TYPE: colType } = columns[0];
    const upperType = String(colType || '').toUpperCase();
    if (!upperType.includes('IT_ADMIN') || !upperType.includes('AUDITOR')) {
      await prisma.$executeRawUnsafe(
        `ALTER TABLE \`${tableName}\` MODIFY COLUMN role_target ENUM('KASUBDIT', 'PENGELOLA', 'PENGGUNA', 'IT_ADMIN', 'AUDITOR') NOT NULL`
      );
      console.log(`[schemaSync] Extended ${tableName}.role_target ENUM with IT_ADMIN and AUDITOR`);
    }
  } catch (err: any) {
    console.warn('[schemaSync] Could not verify Notifications.role_target ENUM:', err?.message || err);
  }
}
