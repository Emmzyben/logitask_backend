import assert from 'node:assert/strict';
import test from 'node:test';
import { companyTaskScope } from '../src/lib/companyScope';

test('company task scope includes legacy tasks only when every remaining user belongs to that company', () => {
  const companyId = 24;
  assert.deepEqual(companyTaskScope(companyId), {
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
  });
});
