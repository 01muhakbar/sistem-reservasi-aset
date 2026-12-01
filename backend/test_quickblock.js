require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const { UsageType } = require('@prisma/client');

async function testQuickBlock() {
  const venue_id = '2b26946d-2e41-4095-a3bd-10a7b4edbf80';
  const start_date = '2026-10-18';
  const end_date = '2026-10-20';
  const event_name = 'Test Quick Block';
  const user_id = '2a648c76-a409-44f4-9eef-7da23b5092fc';

  try {
    const startDate = new Date(start_date);
    startDate.setHours(0, 1, 0, 0);

    const endDate = new Date(end_date);
    endDate.setHours(23, 59, 0, 0);

    const result = await prisma.$transaction(async (tx) => {
      // Create a dummy booking for reference
      const booking = await tx.bookings.create({
        data: {
          booking_code: 'VIP-' + Math.random().toString(36).substring(2, 8).toUpperCase(),
          user_id: user_id,
          event_name: event_name,
          event_description: 'Reservasi VIP Institusi (Quick Block)',
          status: 'approved',
          agreed_to_tos: true,
          agreed_at: new Date()
        }
      });

      // Create schedule(s) directly as 'confirmed'
      let currentDate = new Date(startDate);
      const end_date_adjusted = new Date(endDate);
      
      const createdSchedules = [];

      while (currentDate <= end_date_adjusted) {
        let currentLoopDate = new Date(currentDate.getTime());
        let dailyStart = new Date(currentLoopDate.setHours(0, 1, 0, 0));
        let dailyEnd = new Date(currentLoopDate.setHours(23, 59, 0, 0));

        const schedule = await tx.schedules.create({
          data: {
            booking_id: booking.id,
            venue_id: venue_id,
            usage_type: UsageType.main_event_fullday,
            start_time: dailyStart,
            end_time: dailyEnd,
            status: 'confirmed'
          }
        });
        createdSchedules.push(schedule);
        
        currentDate.setDate(currentDate.getDate() + 1);
      }

      return { booking, schedules: createdSchedules };
    });

    console.log("SUCCESS:", JSON.stringify(result, null, 2));
  } catch (err) {
    console.error("ERROR:", err);
  } finally {
    await prisma.$disconnect();
  }
}

testQuickBlock();
