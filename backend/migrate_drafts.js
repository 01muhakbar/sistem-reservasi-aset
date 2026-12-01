const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const updated = await prisma.bookings.updateMany({
    where: {
      status: 'pending',
      OR: [
        { document_url: null },
        { document_url: '' }
      ]
    },
    data: {
      status: 'draft'
    }
  });
  console.log(`Updated ${updated.count} old stuck bookings to 'draft' status.`);
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
