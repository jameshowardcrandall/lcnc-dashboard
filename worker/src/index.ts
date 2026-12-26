import type { Env } from './types';
import { handleContracts, handleSolicitations, handleDocs, handleMeta, handleStats, handleVendorAnalysis, handleTrends, handlePowerPlatformView, handleAgencyProfile, handleCompetitiveMatrix, handleSetAsideAnalysis, handleGeoAnalysis, handleNaicsAnalysis, handleContractVelocity, handleIncumbentAnalysis } from './api';
import { requireIngestKey } from './auth';
import { pushContracts } from './ingest-usa';
import { pushSolicitations } from './ingest-sam';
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

    // Every POST route writes data, so all of them need the ingest key.
    if (request.method === 'POST') {
      const denied = await requireIngestKey(request, env);
      if (denied) return denied;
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

    // POST /api/ingest/push/contracts — Accept pre-fetched contract data (bypasses TLS issues)
    if (request.method === 'POST' && path === '/api/ingest/push/contracts') {
      try {
        const data = await request.json() as any[];
        const result = await pushContracts(env, data);
        return new Response(JSON.stringify({ ok: true, ...result }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest/push/solicitations — Accept pre-filtered SAM data (bypasses CPU limits)
    if (request.method === 'POST' && path === '/api/ingest/push/solicitations') {
      try {
        const data = await request.json() as any[];
        const result = await pushSolicitations(env, data, url.searchParams.get('snapshot') === '1');
        return new Response(JSON.stringify({ ok: true, ...result }), {
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: e.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
    }

    // POST /api/ingest/complete — record run totals after all chunks are pushed
    if (request.method === 'POST' && path === '/api/ingest/complete') {
      const body = await request.json().catch(() => null) as any;
      if (!body || !['usaspending', 'sam_gov'].includes(body.source)) {
        return new Response(JSON.stringify({ error: 'source must be usaspending or sam_gov' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json', ...corsHeaders() },
        });
      }
      await env.DB.prepare(
        `INSERT OR REPLACE INTO ingest_meta (source, last_run_at, rows_processed, rows_matched, status)
         VALUES (?, datetime('now'), ?, ?, 'ok')`
      ).bind(body.source, Number(body.processed) || 0, Number(body.matched) || 0).run();
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json', ...corsHeaders() },
      });
    }

    return new Response('Not Found', { status: 404, headers: corsHeaders() });
  },
};
