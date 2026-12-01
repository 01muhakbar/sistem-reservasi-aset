const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const booking = await prisma.bookings.findFirst({
    where: {
      booking_code: 'BRG-202610-JRNE5'
    }
  });
  console.log('Booking:', booking);
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
