// Taux indicatifs tirés de la table : aucun fournisseur en direct, aucun montant débité.
import { Body, Controller, Get, Inject, Injectable, Post, Req } from '@nestjs/common';
import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { currency as currencyTable, fxRate } from '@fanours/db';
import {
  buildQuoteAmount,
  REFERENCE_CURRENCY,
  type CurrencyCode,
  type Money,
  type QuoteAmount,
} from '@fanours/pricing';
import type { Request } from 'express';
import { z } from 'zod';
import { adminWrite } from '../../common/admin-write.js';
import { assertCurrency } from '../../common/currency.js';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { reply } from '../../common/http.js';
import { text } from '../../common/input.js';
import { Access } from '../auth/auth.guard.js';
import { throttle } from '../catalog/catalog.controller.js';
import { currency } from '../pricing/contracts.js';
import { RequirePermission } from '../rbac/rbac.guard.js';

const rateInput = z.strictObject({
  quote: currency.refine((code) => code !== REFERENCE_CURRENCY),
  rate: z
    .string()
    .regex(/^\d{1,9}(\.\d{1,10})?$/)
    .refine((value) => /[1-9]/.test(value)),
  asOf: z.iso.datetime(),
  source: text().trim().min(1).max(200),
});

const ratesOutput = z.strictObject({
  base: z.string(),
  indicative: z.literal(true),
  rates: z.array(
    z.strictObject({
      currency: z.string(),
      rate: z.string(),
      asOf: z.iso.datetime(),
      source: z.string(),
    }),
  ),
});

@Injectable()
export class FxService {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  /** Le dernier taux connu de chaque devise ouverte. */
  async latest() {
    const rows = await this.deps.db
      .selectDistinctOn([fxRate.quote], {
        currency: fxRate.quote,
        rate: fxRate.rate,
        asOf: fxRate.asOf,
        source: fxRate.source,
      })
      .from(fxRate)
      .innerJoin(
        currencyTable,
        and(eq(currencyTable.code, fxRate.quote), eq(currencyTable.isEnabled, true)),
      )
      .where(and(eq(fxRate.base, REFERENCE_CURRENCY), lte(fxRate.asOf, sql`now()`)))
      .orderBy(fxRate.quote, desc(fxRate.asOf));
    return rows.map((row) => ({ ...row, asOf: row.asOf.toISOString() }));
  }

  /** Montant affiché à titre indicatif ; `null` sans taux connu. */
  async display(reference: Money, target: CurrencyCode): Promise<QuoteAmount | null> {
    if (reference.currency === target) return buildQuoteAmount(reference, target);
    if (reference.currency !== REFERENCE_CURRENCY) return null;
    const found = (await this.latest()).find((row) => row.currency === target);
    if (!found) return null;
    return buildQuoteAmount(reference, target, {
      rate: found.rate,
      ratedAt: new Date(found.asOf),
    });
  }
}

@Access('public')
@Controller('v1/fx-rates')
export class FxController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(FxService) private readonly fx: FxService,
  ) {}

  @Get()
  async rates(@Req() request: Request) {
    await throttle(this.deps, request);
    return reply(request, ratesOutput, {
      base: REFERENCE_CURRENCY,
      indicative: true,
      rates: await this.fx.latest(),
    });
  }
}

@Controller('v1/admin/fx-rates')
export class FxAdminController {
  constructor(@Inject(DEPS) private readonly deps: AppDeps) {}

  @RequirePermission('price_tier', 'update')
  @Post()
  async publish(@Body() body: unknown, @Req() request: Request) {
    const input = rateInput.parse(body);
    await assertCurrency(this.deps.db, input.quote);
    await adminWrite(
      this.deps,
      request,
      { action: 'fx_rate.published', objectType: 'fx_rate', metadata: { input } },
      async (tx) => {
        await tx
          .insert(fxRate)
          .values({ ...input, base: REFERENCE_CURRENCY, asOf: new Date(input.asOf) });
        return { id: `${REFERENCE_CURRENCY}/${input.quote}` };
      },
    );
    return reply(request, z.strictObject({ quote: z.string() }), { quote: input.quote });
  }
}
