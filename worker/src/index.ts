import type { Env } from './types';
import { handleContracts, handleSolicitations, handleDocs, handleMeta, handleStats, handleVendorAnalysis, handleTrends, handlePowerPlatformView, handleAgencyProfile, handleCompetitiveMatrix, handleSetAsideAnalysis, handleGeoAnalysis, handleNaicsAnalysis, handleContractVelocity, handleIncumbentAnalysis } from './api';
import { ingestUSASpending } from './ingest-usa';
import { downloadSamCsvToR2, parseSamCsvAndIngest } from './ingest-sam';
import { ingestOpportunityDocs } from './ingest-docs';

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    // API routing
    if (request.method === 'GET') {
      if (path === '/api/contracts') return handleContracts(request, env);
      if (path === '/api/solicitations') return handleSolicitations(request, env);
      if (path === '/api/stats') return handleStats(env);
      if (path === '/api/meta') return handleMeta(env);
      if (path === '/api/vendors') return handleVendorAnalysis(env);
      if (path === '/api/trends') return handleTrends(request, env);
      if (path === '/api/power-platform') return handlePowerPlatformView(env);
      if (path === '/api/agency') return handleAgencyProfile(request, env);
      if (path === '/api/competitive-matrix') return handleCompetitiveMatrix(env);
      if (path === '/api/set-aside') return handleSetAsideAnalysis(env);
      if (path === '/api/geo') return handleGeoAnalysis(env);
      if (path === '/api/naics') return handleNaicsAnalysis(env);
      if (path === '/api/velocity') return handleContractVelocity(env);
      if (path === '/api/incumbents') return handleIncumbentAnalysis(env);

      // GET /api/docs/:solId
      const docsMatch = path.match(/^\/api\/docs\/([a-f0-9A-F]+)$/);
      if (docsMatch) return handleDocs(request, env, docsMatch[1]);
    }

    // POST /api/docs/ingest?sol_id=X — trigger doc pull for a specific opportunity
    if (request.method === 'POST' && path === '/api/docs/ingest') {
      const solId = url.searchParams.get('sol_id');
      if (!solId) {
        return new Response(JSON.stringify({ error: 'sol_id parameter required' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
      try {
        const result = await ingestOpportunityDocs(env, solId);
        // Return the docs after ingestion
        const docs = await env.DB.prepare(
          'SELECT id, solicitation_id, filename, file_size, content_type, summary, ingested_at FROM opportunity_docs WHERE solicitation_id = ? ORDER BY ingested_at DESC'
        ).bind(solId).all();
        return new Response(JSON.stringify({ ok: true, ...result, docs: docs.results }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest — manual trigger for full ingestion
    if (request.method === 'POST' && path === '/api/ingest') {
      try {
        const results = await runFullIngestion(env);
        return new Response(JSON.stringify({ ok: true, ...results }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message, stack: e.stack }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest/usaspending — USASpending via Worker fetch (may fail on some .gov TLS)
    if (request.method === 'POST' && path === '/api/ingest/usaspending') {
      try {
        const result = await ingestUSASpending(env);
        return new Response(JSON.stringify({ ok: true, ...result }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message, stack: e.stack }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest/push/contracts — Accept pre-fetched contract data (bypasses TLS issues)
    if (request.method === 'POST' && path === '/api/ingest/push/contracts') {
      try {
        const { pushContracts } = await import('./ingest-usa');
        const data = await request.json() as any[];
        const result = await pushContracts(env, data);
        return new Response(JSON.stringify({ ok: true, ...result }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message, stack: e.stack }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest/push/solicitations — Accept pre-filtered SAM data (bypasses CPU limits)
    if (request.method === 'POST' && path === '/api/ingest/push/solicitations') {
      try {
        const { pushSolicitations } = await import('./ingest-sam');
        const data = await request.json() as any[];
        const result = await pushSolicitations(env, data);
        return new Response(JSON.stringify({ ok: true, ...result }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message, stack: e.stack }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest/sam/download — Download SAM CSV to R2 only
    if (request.method === 'POST' && path === '/api/ingest/sam/download') {
      try {
        await downloadSamCsvToR2(env);
        return new Response(JSON.stringify({ ok: true, phase: 'download' }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message, stack: e.stack }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest/sam/parse — Parse SAM CSV from R2 only
    if (request.method === 'POST' && path === '/api/ingest/sam/parse') {
      try {
        const result = await parseSamCsvAndIngest(env);
        return new Response(JSON.stringify({ ok: true, ...result }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message, stack: e.stack }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    return new Response('Not Found', { status: 404, headers: corsHeaders() });
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runFullIngestion(env));
  },
};

async function runFullIngestion(env: Env): Promise<{
  usaspending: { processed: number; matched: number };
  sam: { processed: number; matched: number };
}> {
  console.log('[Ingest] Starting full ingestion...');

  // Phase 1: Download SAM.gov CSV to R2
  console.log('[Ingest] Downloading SAM.gov CSV to R2...');
  await downloadSamCsvToR2(env);

  // Phase 2: Parse SAM CSV and ingest
  console.log('[Ingest] Parsing SAM.gov CSV...');
  const samResult = await parseSamCsvAndIngest(env);
  console.log(`[Ingest] SAM.gov: ${samResult.processed} processed, ${samResult.matched} matched`);

  // Phase 3: USASpending API
  console.log('[Ingest] Fetching USASpending data...');
  const usaResult = await ingestUSASpending(env);
  console.log(`[Ingest] USASpending: ${usaResult.processed} processed, ${usaResult.matched} matched`);

  console.log('[Ingest] Complete.');
  return { usaspending: usaResult, sam: samResult };
}
