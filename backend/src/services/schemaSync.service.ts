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

/**
 * Ensures LetterNumberPool table exists on existing MySQL databases
 * where production deploys run `prisma generate` without `prisma db push`.
 */
export async function ensureLetterNumberPoolSchema(prisma: PrismaClient): Promise<void> {
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS \`LetterNumberPool\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`year\` INT NOT NULL,
        \`sequence\` INT NOT NULL,
        \`nomor_surat\` VARCHAR(191) NOT NULL,
        \`status\` ENUM('ACTIVE', 'REUSABLE', 'VOID') NOT NULL DEFAULT 'ACTIVE',
        \`booking_id\` VARCHAR(191) NULL,
        \`last_event_name\` VARCHAR(191) NULL,
        \`last_booking_code\` VARCHAR(191) NULL,
        \`released_reason\` TEXT NULL,
        \`released_at\` DATETIME(3) NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updated_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE INDEX \`LetterNumberPool_nomor_surat_key\`(\`nomor_surat\`),
        UNIQUE INDEX \`LetterNumberPool_year_sequence_key\`(\`year\`, \`sequence\`),
        INDEX \`LetterNumberPool_year_status_sequence_idx\`(\`year\`, \`status\`, \`sequence\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
  } catch (err: any) {
    console.warn('[schemaSync] Could not verify LetterNumberPool table:', err?.message || err);
  }
}

/**
 * Ensures Users table has LONGTEXT identity_doc_data and identity_doc_mime columns
 * so uploaded KYC images/PDFs persist safely in MySQL across container redeploys.
 */
export async function ensureUserKycStorageSchema(prisma: PrismaClient): Promise<void> {
  try {
    const columns = await prisma.$queryRaw<Array<{ TABLE_NAME: string; COLUMN_NAME: string }>>`
      SELECT TABLE_NAME, COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND LOWER(TABLE_NAME) = 'users'
    `;

    if (!columns || columns.length === 0) return;

    const tableName = columns[0].TABLE_NAME;
    const existingCols = new Set(columns.map((c) => c.COLUMN_NAME.toLowerCase()));

    const statements: string[] = [];
    if (!existingCols.has('identity_doc_data')) {
      statements.push(`ADD COLUMN identity_doc_data LONGTEXT NULL`);
    }
    if (!existingCols.has('identity_doc_mime')) {
      statements.push(`ADD COLUMN identity_doc_mime VARCHAR(100) NULL`);
    }

    if (statements.length > 0) {
      await prisma.$executeRawUnsafe(`ALTER TABLE \`${tableName}\` ${statements.join(', ')}`);
      console.log(`[schemaSync] Added KYC DB storage columns to ${tableName}: ${statements.length}`);
    }
  } catch (err: any) {
    console.warn('[schemaSync] Could not verify Users KYC storage columns:', err?.message || err);
  }
}

/**
 * Ensures BookingDocuments table exists on existing MySQL databases so uploaded
 * proposal & recommendation PDFs persist safely across ephemeral container redeploys.
 */
export async function ensureBookingDocumentStorageSchema(prisma: PrismaClient): Promise<void> {
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS \`BookingDocuments\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`storage_key\` VARCHAR(191) NOT NULL,
        \`original_name\` VARCHAR(191) NOT NULL,
        \`mime_type\` VARCHAR(100) NOT NULL DEFAULT 'application/pdf',
        \`size_bytes\` INT NOT NULL,
        \`content_base64\` LONGTEXT NOT NULL,
        \`uploaded_by\` VARCHAR(191) NULL,
        \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE INDEX \`BookingDocuments_storage_key_key\`(\`storage_key\`),
        INDEX \`BookingDocuments_created_at_idx\`(\`created_at\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
    `);
  } catch (err: any) {
    console.warn('[schemaSync] Could not verify BookingDocuments table:', err?.message || err);
  }
}
