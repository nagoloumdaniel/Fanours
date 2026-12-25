// Carnet d'adresses de livraison et de facturation, toujours filtré par le compte.
import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { and, asc, count, desc, eq } from 'drizzle-orm';
import { address, type Transaction } from '@fanours/db';
import type { Request } from 'express';
import { z } from 'zod';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { ApiError } from '../../common/errors.js';
import { reply } from '../../common/http.js';
import { authOf } from '../auth/auth.controller.js';
import { idOutput, idParam } from '../catalog/contracts.js';
import { addressInput, address as fields } from '../checkout/contracts.js';

const MAX_ADDRESSES = 20;

const listOutput = z.strictObject({
  addresses: z.array(
    fields.extend({
      id: z.uuid(),
      kind: z.enum(['shipping', 'billing']),
      isDefault: z.boolean(),
    }),
  ),
});

@Controller('v1/addresses')
export class AddressController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @Get()
  async list(@Req() request: Request) {
    const rows = await this.deps.db
      .select()
      .from(address)
      .where(eq(address.userId, authOf(request).userId))
      .orderBy(desc(address.isDefault), asc(address.createdAt));
    return reply(request, listOutput, {
      // Colonnes internes retirées : le schéma de sortie est strict.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      addresses: rows.map(({ userId: _u, createdAt: _c, updatedAt: _m, ...row }) => ({
        ...row,
        kind: row.kind as 'shipping' | 'billing',
      })),
    });
  }

  @Post()
  async create(@Body() body: unknown, @Req() request: Request) {
    const input = addressInput.parse(body);
    const userId = authOf(request).userId;
    const created = await this.deps.db.transaction(async (tx) => {
      const [total] = await tx
        .select({ n: count() })
        .from(address)
        .where(eq(address.userId, userId));
      if (total!.n >= MAX_ADDRESSES) throw new ApiError('conflict');
      if (input.isDefault) await this.clearDefault(tx, userId, input.kind);
      const [row] = await tx
        .insert(address)
        .values({ ...input, userId })
        .returning({ id: address.id });
      return row!;
    });
    return reply(request, idOutput, created);
  }

  @Patch(':id')
  async update(@Param('id') key: string, @Body() body: unknown, @Req() request: Request) {
    const id = idParam.parse(key);
    const input = addressInput.parse(body);
    const userId = authOf(request).userId;
    await this.deps.db.transaction(async (tx) => {
      if (input.isDefault) await this.clearDefault(tx, userId, input.kind);
      const changed = await tx
        .update(address)
        .set({ ...input, updatedAt: new Date() })
        .where(and(eq(address.id, id), eq(address.userId, userId)))
        .returning({ id: address.id });
      if (changed.length === 0) throw new ApiError('not_found');
    });
    return reply(request, idOutput, { id });
  }

  @Delete(':id')
  async remove(@Param('id') key: string, @Req() request: Request) {
    const id = idParam.parse(key);
    const removed = await this.deps.db
      .delete(address)
      .where(and(eq(address.id, id), eq(address.userId, authOf(request).userId)))
      .returning({ id: address.id });
    if (removed.length === 0) throw new ApiError('not_found');
    return reply(request, idOutput, { id });
  }

  private async clearDefault(tx: Transaction, userId: string, kind: string): Promise<void> {
    await tx
      .update(address)
      .set({ isDefault: false })
      .where(and(eq(address.userId, userId), eq(address.kind, kind)));
  }
}
