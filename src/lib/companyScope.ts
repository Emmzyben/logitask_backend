import { Prisma } from '@prisma/client';

export function companyTaskScope(companyId: number): Prisma.TaskWhereInput {
  return {
    OR: [
      { companyId },
      {
        companyId: null,
        AND: [
          { OR: [{ assignedById: null }, { assignedBy: { is: { companyId } } }] },
          { OR: [{ assignedToId: null }, { assignedTo: { is: { companyId } } }] },
        ],
      },
    ],
  };
}
