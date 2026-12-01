const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const bookings = await prisma.bookings.findMany({
    select: {
      booking_code: true,
      status: true,
      document_url: true
    }
  });
  console.log('Bookings:', bookings);
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
