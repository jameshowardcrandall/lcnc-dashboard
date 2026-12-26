import type { Env } from './types';
import { contractsFY, fiscalYearStart, solicitationsFY } from './window';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'public, max-age=300', // 5 min cache
    },
  });
}

function getParams(url: URL) {
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
  const limit = Math.min(250, Math.max(1, parseInt(url.searchParams.get('limit') || '60')));
  const sort = url.searchParams.get('sort') || '';
  const order = url.searchParams.get('order') === 'asc' ? 'ASC' : 'DESC';
  const search = url.searchParams.get('search') || '';
  const platform = url.searchParams.get('platform') || '';
  return { page, limit, sort, order, search, platform };
}

// Valid sort columns to prevent SQL injection
const CONTRACT_SORT_COLS: Record<string, string> = {
  award_date: 'award_date', date: 'award_date',
  amount: 'amount_dollars', amount_dollars: 'amount_dollars',
  contractor: 'contractor', agency: 'agency',
  platform: 'platform', award_id: 'award_id',
};

const SOL_SORT_COLS: Record<string, string> = {
  posted_date: 'posted_date', date: 'posted_date',
  title: 'title', agency: 'agency',
  platform: 'platform', sol_number: 'sol_number',
  response_deadline: 'response_deadline',
};

// Licensing/subscription patterns to exclude when filtering
const LICENSING_PATTERNS = [
  '%LICENSE%', '%LICENS%', '%SUBSCRIPTION%', '%RENEWAL%',
  '%SOFTWARE MAINTENANCE%', '%ANNUAL MAINTENANCE%',
  '%SOFTWARE SUPPORT%', '%PRODUCT SUPPORT%',
];

export async function handleContracts(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { page, limit, sort, order, search, platform } = getParams(url);
  const excludeLicensing = url.searchParams.get('exclude_licensing') === '1';

  // Build WHERE clause
  const conditions: string[] = [];
  const binds: (string | number)[] = [];

  if (search) {
    conditions.push('(contractor LIKE ? OR agency LIKE ? OR description LIKE ?)');
    const s = `%${search}%`;
    binds.push(s, s, s);
  }
  if (platform) {
    conditions.push('platform = ?');
    binds.push(platform);
  }
  if (excludeLicensing) {
    const nots = LICENSING_PATTERNS.map(() => 'UPPER(description) NOT LIKE ?').join(' AND ');
    conditions.push(`(${nots})`);
    binds.push(...LICENSING_PATTERNS);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const licWhere = excludeLicensing
    ? `WHERE ${LICENSING_PATTERNS.map(() => 'UPPER(description) NOT LIKE ?').join(' AND ')}`
    : '';
  const licBinds = excludeLicensing ? [...LICENSING_PATTERNS] : [];
  const sortCol = CONTRACT_SORT_COLS[sort] || 'award_date';
  const offset = (page - 1) * limit;

  // Fetch paginated rows
  const dataQuery = `SELECT * FROM ${contractsFY()} ${where} ORDER BY ${sortCol} ${order} LIMIT ? OFFSET ?`;
  const countQuery = `SELECT COUNT(*) as total FROM ${contractsFY()} ${where}`;

  const [rows, countResult] = await Promise.all([
    env.DB.prepare(dataQuery).bind(...binds, limit, offset).all(),
    env.DB.prepare(countQuery).bind(...binds).first<{ total: number }>(),
  ]);

  // KPIs (respect the licensing filter)
  const [kpiTotals, topAgency, topContractor] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) as total_contracts, SUM(amount_dollars) as total_obligated FROM ${contractsFY()} ${licWhere}`).bind(...licBinds).first(),
    env.DB.prepare(`SELECT agency as name, SUM(amount_dollars) as amount FROM ${contractsFY()} ${licWhere} GROUP BY agency ORDER BY amount DESC LIMIT 1`).bind(...licBinds).first(),
    env.DB.prepare(`SELECT contractor as name, SUM(amount_dollars) as amount FROM ${contractsFY()} ${licWhere} GROUP BY contractor ORDER BY amount DESC LIMIT 1`).bind(...licBinds).first(),
  ]);

  // Chart aggregations
  const [platformSpend, agencySpend, vendorSpend] = await Promise.all([
    env.DB.prepare(`SELECT platform as label, SUM(amount_dollars) as value FROM ${contractsFY()} ${licWhere} GROUP BY platform ORDER BY value DESC`).bind(...licBinds).all(),
    env.DB.prepare(`SELECT agency as label, SUM(amount_dollars) as value FROM ${contractsFY()} ${licWhere} GROUP BY agency ORDER BY value DESC LIMIT 10`).bind(...licBinds).all(),
    env.DB.prepare(`SELECT contractor as label, SUM(amount_dollars) as value FROM ${contractsFY()} ${licWhere} GROUP BY contractor ORDER BY value DESC LIMIT 10`).bind(...licBinds).all(),
  ]);

  return json({
    data: rows.results,
    total: countResult?.total || 0,
    page,
    limit,
    kpis: {
      total_contracts: (kpiTotals as any)?.total_contracts || 0,
      total_obligated: (kpiTotals as any)?.total_obligated || 0,
      top_agency: topAgency || null,
      top_contractor: topContractor || null,
    },
    charts: {
      platform_spend: platformSpend.results,
      agency_spend: agencySpend.results,
      vendor_spend: vendorSpend.results,
    },
  });
}

export async function handleSolicitations(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { page, limit, sort, order, search, platform } = getParams(url);

  const conditions: string[] = [];
  const binds: (string | number)[] = [];

  if (search) {
    conditions.push('(title LIKE ? OR agency LIKE ? OR description LIKE ? OR sol_number LIKE ?)');
    const s = `%${search}%`;
    binds.push(s, s, s, s);
  }
  if (platform) {
    conditions.push('platform = ?');
    binds.push(platform);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const sortCol = SOL_SORT_COLS[sort] || 'posted_date';
  const offset = (page - 1) * limit;

  // Deduplicate by sol_number — keep the most recently posted notice for each
  const dedup = `SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id`;
  const dataQuery = `SELECT * FROM (${dedup}) sub ${where} ORDER BY ${sortCol} ${order} LIMIT ? OFFSET ?`;
  const countQuery = `SELECT COUNT(*) as total FROM (${dedup}) sub ${where}`;

  const [rows, countResult] = await Promise.all([
    env.DB.prepare(dataQuery).bind(...binds, limit, offset).all(),
    env.DB.prepare(countQuery).bind(...binds).first<{ total: number }>(),
  ]);

  // KPIs
  const today = new Date().toISOString().split('T')[0];
  const in14 = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];

  // Deduplicated view for KPIs and charts
  const dedupView = `(SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id)`;

  const [totalOpen, dueSoon, agencyCount, titleMatches] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) as v FROM ${dedupView} WHERE active = 'Yes'`).first<{ v: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) as v FROM ${dedupView} WHERE active = 'Yes' AND response_deadline IS NOT NULL AND response_deadline >= ? AND response_deadline <= ?`
    ).bind(today, in14).first<{ v: number }>(),
    env.DB.prepare(`SELECT COUNT(DISTINCT agency) as v FROM ${dedupView} WHERE active = 'Yes'`).first<{ v: number }>(),
    env.DB.prepare(`SELECT COUNT(*) as v FROM ${dedupView} WHERE active = 'Yes' AND title_match = 1`).first<{ v: number }>(),
  ]);

  // Charts
  const [platformCounts, agencyCounts] = await Promise.all([
    env.DB.prepare(`SELECT platform as label, COUNT(*) as value FROM ${dedupView} WHERE active = 'Yes' GROUP BY platform ORDER BY value DESC`).all(),
    env.DB.prepare(`SELECT agency as label, COUNT(*) as value FROM ${dedupView} WHERE active = 'Yes' GROUP BY agency ORDER BY value DESC LIMIT 10`).all(),
  ]);

  return json({
    data: rows.results,
    total: countResult?.total || 0,
    page,
    limit,
    kpis: {
      open_solicitations: totalOpen?.v || 0,
      due_within_14_days: dueSoon?.v || 0,
      agencies_buying: agencyCount?.v || 0,
      title_matches: titleMatches?.v || 0,
    },
    charts: {
      platform_counts: platformCounts.results,
      agency_counts: agencyCounts.results,
    },
  });
}

export async function handleDocs(request: Request, env: Env, solId: string): Promise<Response> {
  const docs = await env.DB.prepare(
    'SELECT id, solicitation_id, filename, file_size, content_type, summary, ingested_at FROM opportunity_docs WHERE solicitation_id = ? ORDER BY ingested_at DESC'
  ).bind(solId).all();

  const sol = await env.DB.prepare(
    'SELECT id, title, agency, sol_number, sam_url FROM solicitations WHERE id = ?'
  ).bind(solId).first();

  return json({
    solicitation: sol || null,
    docs: docs.results,
  });
}

export async function handleMeta(env: Env): Promise<Response> {
  const meta = await env.DB.prepare('SELECT * FROM ingest_meta').all();
  return json({
    sources: meta.results,
    generated_at: new Date().toISOString(),
  });
}

export async function handleStats(env: Env): Promise<Response> {
  // Lightweight endpoint for initial page load — just KPIs and chart data
  const today = new Date().toISOString().split('T')[0];
  const in14 = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];

  const [
    contractTotals, topAgency, topContractor,
    platformSpend, agencySpend, vendorSpend,
    solTotal, solDue, solAgencies, solTitleMatches,
    solPlatCounts, solAgencyCounts,
    meta,
  ] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) as total_contracts, SUM(amount_dollars) as total_obligated FROM ${contractsFY()}`).first(),
    env.DB.prepare(`SELECT agency as name, SUM(amount_dollars) as amount FROM ${contractsFY()} GROUP BY agency ORDER BY amount DESC LIMIT 1`).first(),
    env.DB.prepare(`SELECT contractor as name, SUM(amount_dollars) as amount FROM ${contractsFY()} GROUP BY contractor ORDER BY amount DESC LIMIT 1`).first(),
    env.DB.prepare(`SELECT platform as label, SUM(amount_dollars) as value FROM ${contractsFY()} GROUP BY platform ORDER BY value DESC`).all(),
    env.DB.prepare(`SELECT agency as label, SUM(amount_dollars) as value FROM ${contractsFY()} GROUP BY agency ORDER BY value DESC LIMIT 10`).all(),
    env.DB.prepare(`SELECT contractor as label, SUM(amount_dollars) as value FROM ${contractsFY()} GROUP BY contractor ORDER BY value DESC LIMIT 10`).all(),
    env.DB.prepare(`SELECT COUNT(*) as v FROM (SELECT s.* FROM ${solicitationsFY()} s INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g ON s.id = g.max_id) WHERE active = 'Yes'`).first<{ v: number }>(),
    env.DB.prepare(`SELECT COUNT(*) as v FROM (SELECT s.* FROM ${solicitationsFY()} s INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g ON s.id = g.max_id) WHERE active = 'Yes' AND response_deadline IS NOT NULL AND response_deadline >= ? AND response_deadline <= ?`).bind(today, in14).first<{ v: number }>(),
    env.DB.prepare(`SELECT COUNT(DISTINCT agency) as v FROM (SELECT s.* FROM ${solicitationsFY()} s INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g ON s.id = g.max_id) WHERE active = 'Yes'`).first<{ v: number }>(),
    env.DB.prepare(`SELECT COUNT(*) as v FROM (SELECT s.* FROM ${solicitationsFY()} s INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g ON s.id = g.max_id) WHERE active = 'Yes' AND title_match = 1`).first<{ v: number }>(),
    env.DB.prepare(`SELECT platform as label, COUNT(*) as value FROM (SELECT s.* FROM ${solicitationsFY()} s INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g ON s.id = g.max_id) WHERE active = 'Yes' GROUP BY platform ORDER BY value DESC`).all(),
    env.DB.prepare(`SELECT agency as label, COUNT(*) as value FROM (SELECT s.* FROM ${solicitationsFY()} s INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g ON s.id = g.max_id) WHERE active = 'Yes' GROUP BY agency ORDER BY value DESC LIMIT 10`).all(),
    env.DB.prepare('SELECT * FROM ingest_meta').all(),
  ]);

  return json({
    contracts: {
      kpis: {
        total_contracts: (contractTotals as any)?.total_contracts || 0,
        total_obligated: (contractTotals as any)?.total_obligated || 0,
        top_agency: topAgency,
        top_contractor: topContractor,
      },
      charts: {
        platform_spend: platformSpend.results,
        agency_spend: agencySpend.results,
        vendor_spend: vendorSpend.results,
      },
    },
    solicitations: {
      kpis: {
        open_solicitations: solTotal?.v || 0,
        due_within_14_days: solDue?.v || 0,
        agencies_buying: solAgencies?.v || 0,
        title_matches: solTitleMatches?.v || 0,
      },
      charts: {
        platform_counts: solPlatCounts.results,
        agency_counts: solAgencyCounts.results,
      },
    },
    meta: meta.results,
  });
}

export async function handleTrends(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const excludeLicensing = url.searchParams.get('exclude_licensing') === '1';

  const licWhere = excludeLicensing
    ? `WHERE ${LICENSING_PATTERNS.map(() => 'UPPER(description) NOT LIKE ?').join(' AND ')}`
    : '';
  const licBinds = excludeLicensing ? [...LICENSING_PATTERNS] : [];

  // Monthly spend by platform (contracts)
  const monthlyPlatform = await env.DB.prepare(
    `SELECT strftime('%Y-%m', award_date) as month, platform, SUM(amount_dollars) as spend, COUNT(*) as count
     FROM ${contractsFY()} ${licWhere}
     GROUP BY month, platform
     ORDER BY month ASC, spend DESC`
  ).bind(...licBinds).all();

  // Monthly total spend
  const monthlyTotal = await env.DB.prepare(
    `SELECT strftime('%Y-%m', award_date) as month, SUM(amount_dollars) as spend, COUNT(*) as count
     FROM ${contractsFY()} ${licWhere}
     GROUP BY month
     ORDER BY month ASC`
  ).bind(...licBinds).all();

  // Monthly solicitation counts by platform (deduplicated)
  const dedupView = `(SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id)`;
  const monthlySols = await env.DB.prepare(
    `SELECT strftime('%Y-%m', posted_date) as month, platform, COUNT(*) as count
     FROM ${dedupView}
     GROUP BY month, platform
     ORDER BY month ASC, count DESC`
  ).all();

  // Build structured response: { months: [...], platforms: { "ServiceNow": [spend_m1, spend_m2, ...], ... } }
  const months = [...new Set((monthlyTotal.results as any[]).map(r => r.month))].sort();
  const platformSpend: Record<string, number[]> = {};
  const platformCount: Record<string, number[]> = {};

  for (const row of monthlyPlatform.results as any[]) {
    if (!platformSpend[row.platform]) platformSpend[row.platform] = new Array(months.length).fill(0);
    const idx = months.indexOf(row.month);
    if (idx >= 0) {
      platformSpend[row.platform][idx] = row.spend;
      if (!platformCount[row.platform]) platformCount[row.platform] = new Array(months.length).fill(0);
      platformCount[row.platform][idx] = row.count;
    }
  }

  const solPlatformCount: Record<string, number[]> = {};
  const solMonths = [...new Set((monthlySols.results as any[]).map(r => r.month))].sort();
  for (const row of monthlySols.results as any[]) {
    if (!solPlatformCount[row.platform]) solPlatformCount[row.platform] = new Array(solMonths.length).fill(0);
    const idx = solMonths.indexOf(row.month);
    if (idx >= 0) solPlatformCount[row.platform][idx] = row.count;
  }

  return json({
    contracts: {
      months,
      total: (monthlyTotal.results as any[]).map(r => r.spend),
      total_count: (monthlyTotal.results as any[]).map(r => r.count),
      by_platform_spend: platformSpend,
      by_platform_count: platformCount,
    },
    solicitations: {
      months: solMonths,
      by_platform_count: solPlatformCount,
    },
  });
}

export async function handlePowerPlatformView(env: Env): Promise<Response> {
  // Power Platform competitive analysis — dedicated view

  // 1. Power Platform contracts vs competitors
  const ppContracts = await env.DB.prepare(
    `SELECT platform, COUNT(*) as wins, SUM(amount_dollars) as total_spend,
            AVG(amount_dollars) as avg_deal, MIN(award_date) as earliest, MAX(award_date) as latest
     FROM ${contractsFY()}
     GROUP BY platform
     ORDER BY total_spend DESC`
  ).all();

  // 2. Power Platform specific contracts with vendor details
  const ppDetails = await env.DB.prepare(
    `SELECT contractor, COUNT(*) as wins, SUM(amount_dollars) as total, GROUP_CONCAT(DISTINCT agency) as agencies
     FROM ${contractsFY()} WHERE platform = 'Power Platform'
     GROUP BY contractor ORDER BY total DESC LIMIT 15`
  ).all();

  // 3. Agencies buying Power Platform vs others
  const ppAgencies = await env.DB.prepare(
    `SELECT agency, platform, SUM(amount_dollars) as spend, COUNT(*) as count
     FROM ${contractsFY()}
     WHERE agency IN (SELECT agency FROM ${contractsFY()} WHERE platform = 'Power Platform')
     GROUP BY agency, platform
     ORDER BY agency, spend DESC`
  ).all();

  // Build agency comparison: which agencies buy PP and what else they buy
  const agencyMap: Record<string, { power_platform: number; others: Record<string, number> }> = {};
  for (const row of ppAgencies.results as any[]) {
    if (!agencyMap[row.agency]) agencyMap[row.agency] = { power_platform: 0, others: {} };
    if (row.platform === 'Power Platform') {
      agencyMap[row.agency].power_platform = row.spend;
    } else {
      agencyMap[row.agency].others[row.platform] = row.spend;
    }
  }

  // 4. Power Platform solicitations pipeline
  const dedupView = `(SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id)`;

  const ppSols = await env.DB.prepare(
    `SELECT * FROM ${dedupView} WHERE platform = 'Power Platform' AND active = 'Yes' ORDER BY posted_date DESC`
  ).all();

  // 5. Monthly trend: Power Platform vs top 3 competitors
  const topCompetitors = (ppContracts.results as any[])
    .filter(r => r.platform !== 'Power Platform')
    .slice(0, 4)
    .map(r => r.platform);

  const trendPlatforms = ['Power Platform', ...topCompetitors];
  const trendQuery = await env.DB.prepare(
    `SELECT strftime('%Y-%m', award_date) as month, platform, SUM(amount_dollars) as spend
     FROM ${contractsFY()}
     WHERE platform IN (${trendPlatforms.map(() => '?').join(',')})
     GROUP BY month, platform
     ORDER BY month ASC`
  ).bind(...trendPlatforms).all();

  const trendMonths = [...new Set((trendQuery.results as any[]).map(r => r.month))].sort();
  const trendData: Record<string, number[]> = {};
  for (const p of trendPlatforms) trendData[p] = new Array(trendMonths.length).fill(0);
  for (const row of trendQuery.results as any[]) {
    const idx = trendMonths.indexOf(row.month);
    if (idx >= 0 && trendData[row.platform]) trendData[row.platform][idx] = row.spend;
  }

  // 6. Win rate comparison: avg deal size and frequency
  const platformStats = (ppContracts.results as any[]).map(r => ({
    platform: r.platform,
    wins: r.wins,
    total_spend: r.total_spend,
    avg_deal: r.avg_deal,
    market_share_pct: 0, // computed below
  }));
  const totalMarket = platformStats.reduce((s, r) => s + r.total_spend, 0);
  for (const r of platformStats) r.market_share_pct = totalMarket > 0 ? (r.total_spend / totalMarket * 100) : 0;

  return json({
    platform_comparison: platformStats,
    pp_vendors: ppDetails.results,
    pp_agency_overlap: agencyMap,
    pp_solicitations: ppSols.results,
    trend: { months: trendMonths, data: trendData },
    total_market: totalMarket,
  });
}

export async function handleVendorAnalysis(env: Env): Promise<Response> {
  // Vendor wins grouped by platform — who's winning what
  const vendorPlatform = await env.DB.prepare(
    `SELECT contractor, platform, COUNT(*) as wins, SUM(amount_dollars) as total_amount
     FROM ${contractsFY()}
     GROUP BY contractor, platform
     ORDER BY total_amount DESC
     LIMIT 50`
  ).all();

  // Top vendors by total wins and spend
  const topVendors = await env.DB.prepare(
    `SELECT contractor,
            COUNT(*) as total_wins,
            SUM(amount_dollars) as total_amount,
            COUNT(DISTINCT platform) as platforms_count,
            GROUP_CONCAT(DISTINCT platform) as platforms,
            COUNT(DISTINCT agency) as agencies_served
     FROM ${contractsFY()}
     GROUP BY contractor
     ORDER BY total_amount DESC
     LIMIT 20`
  ).all();

  // Platform market share by vendor
  const platformVendors = await env.DB.prepare(
    `SELECT platform,
            contractor,
            SUM(amount_dollars) as amount,
            COUNT(*) as wins
     FROM ${contractsFY()}
     GROUP BY platform, contractor
     ORDER BY platform, amount DESC`
  ).all();

  // Group by platform for easier frontend rendering
  const byPlatform: Record<string, any[]> = {};
  for (const row of platformVendors.results as any[]) {
    if (!byPlatform[row.platform]) byPlatform[row.platform] = [];
    byPlatform[row.platform].push({
      vendor: row.contractor,
      amount: row.amount,
      wins: row.wins,
    });
  }

  return json({
    top_vendors: topVendors.results,
    vendor_platform: vendorPlatform.results,
    by_platform: byPlatform,
  });
}

// ---------------------------------------------------------------------------
// Agency Profile
// ---------------------------------------------------------------------------
export async function handleAgencyProfile(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const name = url.searchParams.get('name');

  const dedupView = `(SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id)`;

  if (!name) {
    // Return top agencies list with spend totals
    const agencies = await env.DB.prepare(
      `SELECT agency, COUNT(*) as contract_count, SUM(amount_dollars) as total_spend,
              COUNT(DISTINCT platform) as platforms, COUNT(DISTINCT contractor) as vendors
       FROM ${contractsFY()} GROUP BY agency ORDER BY total_spend DESC LIMIT 50`
    ).all();
    return json({ agencies: agencies.results });
  }

  const { page, limit } = getParams(url);
  const offset = (page - 1) * limit;

  const [contracts, platforms, vendors, spend, monthly, solicitations] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM ${contractsFY()} WHERE agency = ? ORDER BY award_date DESC LIMIT ? OFFSET ?`
    ).bind(name, limit, offset).all(),
    env.DB.prepare(
      `SELECT platform, COUNT(*) as count, SUM(amount_dollars) as spend
       FROM ${contractsFY()} WHERE agency = ? GROUP BY platform ORDER BY spend DESC`
    ).bind(name).all(),
    env.DB.prepare(
      `SELECT contractor, COUNT(*) as wins, SUM(amount_dollars) as total
       FROM ${contractsFY()} WHERE agency = ? GROUP BY contractor ORDER BY total DESC LIMIT 15`
    ).bind(name).all(),
    env.DB.prepare(
      `SELECT SUM(amount_dollars) as total_spend, COUNT(*) as total_contracts
       FROM ${contractsFY()} WHERE agency = ?`
    ).bind(name).first(),
    env.DB.prepare(
      `SELECT strftime('%Y-%m', award_date) as month, SUM(amount_dollars) as spend, COUNT(*) as count
       FROM ${contractsFY()} WHERE agency = ? GROUP BY month ORDER BY month ASC`
    ).bind(name).all(),
    env.DB.prepare(
      `SELECT * FROM ${dedupView} WHERE agency = ? ORDER BY posted_date DESC LIMIT 50`
    ).bind(name).all(),
  ]);

  const countResult = await env.DB.prepare(
    `SELECT COUNT(*) as total FROM ${contractsFY()} WHERE agency = ?`
  ).bind(name).first<{ total: number }>();

  return json({
    agency: name,
    total_spend: (spend as any)?.total_spend || 0,
    total_contracts: (spend as any)?.total_contracts || 0,
    contracts: { data: contracts.results, total: countResult?.total || 0, page, limit },
    platforms: platforms.results,
    vendors: vendors.results,
    monthly_trend: monthly.results,
    solicitations: solicitations.results,
  });
}

// ---------------------------------------------------------------------------
// Competitive Matrix
// ---------------------------------------------------------------------------
export async function handleCompetitiveMatrix(env: Env): Promise<Response> {
  // Per-platform stats
  const platformStats = await env.DB.prepare(
    `SELECT platform,
            COUNT(*) as wins,
            SUM(amount_dollars) as total_spend,
            AVG(amount_dollars) as avg_deal,
            COUNT(DISTINCT agency) as agency_count,
            GROUP_CONCAT(DISTINCT agency) as agencies,
            COUNT(DISTINCT contractor) as vendor_count
     FROM ${contractsFY()} GROUP BY platform ORDER BY total_spend DESC`
  ).all();

  // Top vendors per platform
  const topVendors = await env.DB.prepare(
    `SELECT platform, contractor, SUM(amount_dollars) as amount, COUNT(*) as wins
     FROM ${contractsFY()} GROUP BY platform, contractor ORDER BY platform, amount DESC`
  ).all();

  const topVendorsByPlatform: Record<string, any[]> = {};
  for (const row of topVendors.results as any[]) {
    if (!topVendorsByPlatform[row.platform]) topVendorsByPlatform[row.platform] = [];
    if (topVendorsByPlatform[row.platform].length < 5) {
      topVendorsByPlatform[row.platform].push({
        vendor: row.contractor, amount: row.amount, wins: row.wins,
      });
    }
  }

  // Agency-platform pairs for overlap calculation
  const agencyPlatforms = await env.DB.prepare(
    `SELECT DISTINCT agency, platform FROM ${contractsFY()}`
  ).all();

  // Build agency -> platforms set
  const agencyMap: Record<string, Set<string>> = {};
  for (const row of agencyPlatforms.results as any[]) {
    if (!agencyMap[row.agency]) agencyMap[row.agency] = new Set();
    agencyMap[row.agency].add(row.platform);
  }

  // Multi-platform agencies
  const multiPlatformAgencies: Record<string, string[]> = {};
  for (const [agency, platforms] of Object.entries(agencyMap)) {
    if (platforms.size > 1) {
      multiPlatformAgencies[agency] = [...platforms];
    }
  }

  // Agency overlap matrix: for each pair of platforms, how many agencies buy both
  const allPlatforms = (platformStats.results as any[]).map(r => r.platform);
  const overlapMatrix: Record<string, Record<string, number>> = {};
  for (const p1 of allPlatforms) {
    overlapMatrix[p1] = {};
    for (const p2 of allPlatforms) {
      if (p1 === p2) {
        overlapMatrix[p1][p2] = Object.values(agencyMap).filter(s => s.has(p1)).length;
      } else {
        overlapMatrix[p1][p2] = Object.values(agencyMap).filter(s => s.has(p1) && s.has(p2)).length;
      }
    }
  }

  // Enrich platform stats with top vendors
  const enriched = (platformStats.results as any[]).map(r => ({
    ...r,
    top_vendors: topVendorsByPlatform[r.platform] || [],
  }));

  return json({
    platforms: enriched,
    agency_overlap_matrix: overlapMatrix,
    multi_platform_agencies: multiPlatformAgencies,
  });
}

// ---------------------------------------------------------------------------
// Set-Aside Analysis
// ---------------------------------------------------------------------------
export async function handleSetAsideAnalysis(env: Env): Promise<Response> {
  const dedupView = `(SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id)`;

  // Group solicitations by set_aside
  const [setAsideTypes, platformBreakdown, smallBiz] = await Promise.all([
    env.DB.prepare(
      `SELECT set_aside, COUNT(*) as count, COUNT(DISTINCT agency) as agencies,
              COUNT(DISTINCT platform) as platforms
       FROM ${dedupView}
       WHERE set_aside IS NOT NULL AND set_aside != ''
       GROUP BY set_aside ORDER BY count DESC`
    ).all(),
    env.DB.prepare(
      `SELECT set_aside, platform, COUNT(*) as count
       FROM ${dedupView}
       WHERE set_aside IS NOT NULL AND set_aside != ''
       GROUP BY set_aside, platform ORDER BY set_aside, count DESC`
    ).all(),
    env.DB.prepare(
      `SELECT * FROM ${dedupView}
       WHERE set_aside IS NOT NULL AND set_aside != '' AND active = 'Yes'
       ORDER BY response_deadline ASC LIMIT 50`
    ).all(),
  ]);

  // Build platform breakdown per set-aside type
  const breakdownMap: Record<string, any[]> = {};
  for (const row of platformBreakdown.results as any[]) {
    if (!breakdownMap[row.set_aside]) breakdownMap[row.set_aside] = [];
    breakdownMap[row.set_aside].push({ platform: row.platform, count: row.count });
  }

  return json({
    set_aside_types: (setAsideTypes.results as any[]).map(r => ({
      ...r,
      platform_breakdown: breakdownMap[r.set_aside] || [],
    })),
    small_business_opportunities: smallBiz.results,
  });
}

// ---------------------------------------------------------------------------
// Geographic Analysis
// ---------------------------------------------------------------------------
export async function handleGeoAnalysis(env: Env): Promise<Response> {
  const dedupView = `(SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id)`;

  const [stateCounts, statePlatform, topCities] = await Promise.all([
    env.DB.prepare(
      `SELECT pop_state, COUNT(*) as count, COUNT(DISTINCT agency) as agencies,
              COUNT(DISTINCT platform) as platforms
       FROM ${dedupView}
       WHERE pop_state IS NOT NULL AND pop_state != ''
       GROUP BY pop_state ORDER BY count DESC`
    ).all(),
    env.DB.prepare(
      `SELECT pop_state, platform, COUNT(*) as count
       FROM ${dedupView}
       WHERE pop_state IS NOT NULL AND pop_state != ''
       GROUP BY pop_state, platform ORDER BY pop_state, count DESC`
    ).all(),
    env.DB.prepare(
      `SELECT pop_state, pop_city, COUNT(*) as count, COUNT(DISTINCT platform) as platforms
       FROM ${dedupView}
       WHERE pop_city IS NOT NULL AND pop_city != ''
       GROUP BY pop_state, pop_city ORDER BY count DESC LIMIT 30`
    ).all(),
  ]);

  // Build state + platform breakdown
  const statePlatformMap: Record<string, any[]> = {};
  for (const row of statePlatform.results as any[]) {
    if (!statePlatformMap[row.pop_state]) statePlatformMap[row.pop_state] = [];
    statePlatformMap[row.pop_state].push({ platform: row.platform, count: row.count });
  }

  return json({
    states: (stateCounts.results as any[]).map(r => ({
      ...r,
      platform_breakdown: statePlatformMap[r.pop_state] || [],
    })),
    top_cities: topCities.results,
  });
}

// ---------------------------------------------------------------------------
// NAICS Analysis
// ---------------------------------------------------------------------------
export async function handleNaicsAnalysis(env: Env): Promise<Response> {
  const dedupView = `(SELECT s.* FROM ${solicitationsFY()} s
    INNER JOIN (SELECT COALESCE(sol_number, id) as grp, id as max_id, MAX(posted_date || id) as newest
                FROM ${solicitationsFY()} GROUP BY COALESCE(sol_number, id)) g
    ON s.id = g.max_id)`;

  const NAICS_DESCRIPTIONS: Record<string, string> = {
    '541511': 'Custom Computer Programming Services',
    '541512': 'Computer Systems Design Services',
    '541519': 'Other Computer Related Services',
    '518210': 'Data Processing, Hosting, and Related Services',
    '541513': 'Computer Facilities Management Services',
    '541330': 'Engineering Services',
    '541611': 'Administrative Management and General Management Consulting Services',
    '561110': 'Office Administrative Services',
  };

  const [naicsCounts, naicsPlatform] = await Promise.all([
    env.DB.prepare(
      `SELECT naics_code, COUNT(*) as count, COUNT(DISTINCT agency) as agencies,
              COUNT(DISTINCT platform) as platforms
       FROM ${dedupView}
       WHERE naics_code IS NOT NULL AND naics_code != ''
       GROUP BY naics_code ORDER BY count DESC LIMIT 30`
    ).all(),
    env.DB.prepare(
      `SELECT naics_code, platform, COUNT(*) as count
       FROM ${dedupView}
       WHERE naics_code IS NOT NULL AND naics_code != ''
       GROUP BY naics_code, platform ORDER BY naics_code, count DESC`
    ).all(),
  ]);

  const platformMap: Record<string, any[]> = {};
  for (const row of naicsPlatform.results as any[]) {
    if (!platformMap[row.naics_code]) platformMap[row.naics_code] = [];
    platformMap[row.naics_code].push({ platform: row.platform, count: row.count });
  }

  return json({
    naics_codes: (naicsCounts.results as any[]).map(r => ({
      ...r,
      description: NAICS_DESCRIPTIONS[r.naics_code] || null,
      platform_breakdown: platformMap[r.naics_code] || [],
    })),
    naics_lookup: NAICS_DESCRIPTIONS,
  });
}

// ---------------------------------------------------------------------------
// Contract Velocity
// ---------------------------------------------------------------------------
export async function handleContractVelocity(env: Env): Promise<Response> {
  // Compare equal, back-to-back windows inside the fiscal year: 90 days each once
  // there are 180 days of data, shorter earlier in the year.
  const day = 86400000;
  const elapsed = Math.floor((Date.now() - Date.parse(fiscalYearStart())) / day);
  const windowDays = Math.max(1, Math.min(90, Math.floor(elapsed / 2)));
  const isoDaysAgo = (n: number) => new Date(Date.now() - n * day).toISOString().split('T')[0];
  const recentStart = isoDaysAgo(windowDays);
  const priorStart = isoDaysAgo(windowDays * 2);

  const [platformTiming, recentSpend, priorSpend] = await Promise.all([
    env.DB.prepare(
      `SELECT platform,
              COUNT(*) as total_contracts,
              SUM(amount_dollars) as total_spend,
              MIN(award_date) as earliest,
              MAX(award_date) as latest,
              AVG(amount_dollars) as avg_deal
       FROM ${contractsFY()} GROUP BY platform ORDER BY total_spend DESC`
    ).all(),
    // Recent window
    env.DB.prepare(
      `SELECT platform, COUNT(*) as contracts, SUM(amount_dollars) as spend
       FROM ${contractsFY()} WHERE award_date >= ? GROUP BY platform`
    ).bind(recentStart).all(),
    // Prior window of the same length
    env.DB.prepare(
      `SELECT platform, COUNT(*) as contracts, SUM(amount_dollars) as spend
       FROM ${contractsFY()} WHERE award_date >= ? AND award_date < ? GROUP BY platform`
    ).bind(priorStart, recentStart).all(),
  ]);

  const recentMap: Record<string, any> = {};
  for (const row of recentSpend.results as any[]) recentMap[row.platform] = row;
  const priorMap: Record<string, any> = {};
  for (const row of priorSpend.results as any[]) priorMap[row.platform] = row;

  const velocity = (platformTiming.results as any[]).map(r => {
    const earliest = new Date(r.earliest).getTime();
    const latest = new Date(r.latest).getTime();
    const spanDays = Math.max(1, (latest - earliest) / 86400000);
    const contractsPerMonth = r.total_contracts / (spanDays / 30);
    const recent = recentMap[r.platform] || { contracts: 0, spend: 0 };
    const prior = priorMap[r.platform] || { contracts: 0, spend: 0 };
    const momentumPct = prior.spend > 0
      ? ((recent.spend - prior.spend) / prior.spend) * 100
      : recent.spend > 0 ? 100 : 0;

    return {
      platform: r.platform,
      total_contracts: r.total_contracts,
      total_spend: r.total_spend,
      earliest: r.earliest,
      latest: r.latest,
      span_days: Math.round(spanDays),
      avg_deal: r.avg_deal,
      contracts_per_month: Math.round(contractsPerMonth * 100) / 100,
      recent: { contracts: recent.contracts, spend: recent.spend },
      prior: { contracts: prior.contracts, spend: prior.spend },
      momentum_pct: Math.round(momentumPct * 100) / 100,
    };
  });

  return json({ velocity, window_days: windowDays });
}

// ---------------------------------------------------------------------------
// Incumbent Analysis
// ---------------------------------------------------------------------------
export async function handleIncumbentAnalysis(env: Env): Promise<Response> {
  // Top contractor per agency
  const agencyContractors = await env.DB.prepare(
    `SELECT agency, contractor, platform, COUNT(*) as wins, SUM(amount_dollars) as total_spend,
            MIN(award_date) as first_award, MAX(award_date) as last_award
     FROM ${contractsFY()} GROUP BY agency, contractor ORDER BY agency, total_spend DESC`
  ).all();

  // Build incumbent map: per agency, the top contractor (by spend)
  const agencyMap: Record<string, any[]> = {};
  for (const row of agencyContractors.results as any[]) {
    if (!agencyMap[row.agency]) agencyMap[row.agency] = [];
    agencyMap[row.agency].push(row);
  }

  const incumbentMap: Record<string, any> = {};
  const multiVendor: string[] = [];
  const singleVendor: string[] = [];

  for (const [agency, vendors] of Object.entries(agencyMap)) {
    const top = vendors[0];
    const today = new Date();
    const lastAward = new Date(top.last_award);
    const daysSinceLastAward = Math.round((today.getTime() - lastAward.getTime()) / 86400000);

    incumbentMap[agency] = {
      incumbent: top.contractor,
      platform: top.platform,
      wins: top.wins,
      total_spend: top.total_spend,
      first_award: top.first_award,
      last_award: top.last_award,
      days_since_last_award: daysSinceLastAward,
      vulnerable: top.wins <= 2 || daysSinceLastAward > 365,
      vendor_count: vendors.length,
    };

    if (vendors.length > 1) {
      multiVendor.push(agency);
    } else {
      singleVendor.push(agency);
    }
  }

  return json({
    incumbent_map: incumbentMap,
    multi_vendor_agencies: multiVendor,
    single_vendor_agencies: singleVendor,
    summary: {
      total_agencies: Object.keys(incumbentMap).length,
      multi_vendor_count: multiVendor.length,
      single_vendor_count: singleVendor.length,
      vulnerable_count: Object.values(incumbentMap).filter((v: any) => v.vulnerable).length,
    },
  });
}
