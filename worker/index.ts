/**
 * Cloudflare Worker entry point. Static site assets (the Astro build in
 * ./dist) are served by the assets layer; this Worker only receives /api/*
 * requests (see `run_worker_first` in wrangler.jsonc).
 */
import { handleContact } from './contact';
import type { Env, ExecutionContext, ScheduledController } from './env';
import { json, methodNotAllowed } from './http';
import { handleSumitCancel, handleSumitIpn, handleSumitReturn } from './order/callbacks';
import { handleCreateOrder } from './order/create';
import { FILE_PATH_PATTERN, handleFile, type FileKind } from './order/files';
import { handleSimulatePay } from './order/simulate';
import { runSweep } from './order/sweep';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/country') {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      const cf = (request as Request & { cf?: { country?: string } }).cf;
      const country = (cf?.country ?? '').toUpperCase();
      return json({ country: /^[A-Z]{2}$/.test(country) ? country : '' });
    }

    if (url.pathname === '/api/contact') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      return handleContact(request, env);
    }

    if (url.pathname === '/api/order') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      return handleCreateOrder(request, env, ctx);
    }

    if (url.pathname === '/api/simulate/pay') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      return handleSimulatePay(request, env, ctx);
    }

    if (url.pathname === '/api/sumit/return') {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      return handleSumitReturn(request, env, ctx);
    }

    if (url.pathname === '/api/sumit/cancel') {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      return handleSumitCancel(request, env);
    }

    if (url.pathname === '/api/sumit/ipn') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      return handleSumitIpn(request, env, ctx);
    }

    const file = FILE_PATH_PATTERN.exec(url.pathname);
    if (file) {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      return handleFile(request, env, file[1], file[2] as FileKind);
    }

    // Anything else routed here falls through to the static assets.
    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await runSweep(env);
  },
};
