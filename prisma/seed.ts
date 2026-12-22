import { PrismaClient } from '@prisma/client';
import { getDatabaseUrl } from '../src/lib/databaseUrl';

const prisma = new PrismaClient({
  datasourceUrl: getDatabaseUrl(),
});

async function main() {
  const departments = [
    { name: 'Documentation', description: 'Prepare shipping documents and process Form M documentation.' },
    { name: 'Customs Clearance', description: 'Follow up on customs examination and clearance.' },
    { name: 'Operations', description: 'Monitor container movement and coordinate cargo delivery.' },
    { name: 'Logistics', description: 'Arrange transportation and track cargo movement.' },
    { name: 'Warehousing', description: 'Record incoming and outgoing goods and update inventory.' },
    { name: 'Accounts', description: 'Prepare invoices and follow up on customer payments.' },
    { name: 'Customer Service', description: 'Follow up with clients and provide shipment updates.' },
  ];

  for (const dept of departments) {
    await prisma.department.upsert({
      where: { name: dept.name },
      update: {},
      create: dept,
    });
  }

  console.log('Seeded departments successfully.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
