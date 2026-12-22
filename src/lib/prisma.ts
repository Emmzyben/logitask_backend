import { PrismaClient } from '@prisma/client';
import { getDatabaseUrl } from './databaseUrl';

export const prisma = new PrismaClient({
  datasourceUrl: getDatabaseUrl(),
});
