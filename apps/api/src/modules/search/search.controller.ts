import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { DEPS, type AppDeps } from '../../common/deps.js';
import { clientOf, reply } from '../../common/http.js';
import { rateLimit, RATE_LIMITS } from '../../common/rate-limit.js';
import { Access } from '../auth/auth.guard.js';
import { searchOutput, searchQuery } from './contracts.js';
import { SearchService } from './search.service.js';

@Access('public')
@Controller('v1/search')
export class SearchController {
  constructor(
    @Inject(DEPS) private readonly deps: AppDeps,
    @Inject(SearchService) private readonly searchService: SearchService,
  ) {}

  @Get()
  async search(@Query() query: unknown, @Req() request: Request) {
    const { ipHash } = clientOf(request, this.deps.config.logHashKey);
    await rateLimit(this.deps.redis, `search:${ipHash}`, RATE_LIMITS.search);
    return reply(request, searchOutput, await this.searchService.search(searchQuery.parse(query)));
  }
}
