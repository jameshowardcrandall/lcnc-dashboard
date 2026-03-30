import type { Env } from './types';
import { matchKeywords, formatAmount } from './keywords';

const USASPENDING_URL = 'https://api.usaspending.gov/api/v2/search/spending_by_award/';

const SEARCH_KEYWORDS = [
  'servicenow', 'appian', 'power platform', 'low code', 'no code',
  'outsystems', 'mendix', 'pega', 'unqork', 'power apps', 'nintex',
  'kissflow', 'creatio', 'palantir', 'low-code', 'no-code',
  'uipath', 'automation anywhere', 'blue prism', 'salesforce',
  'oracle apex', 'smartsheet', 'quickbase', 'mulesoft', 'boomi', 'sap',
  'tableau', 'dataverse', 'citizen developer', 'robotic process automation',
];

interface USASpendingResult {
  'Award ID': string;
  'Recipient Name': string;
  'Total Obligation'?: number;
  'Award Amount'?: number;
  'Awarding Agency': string;
  'Award Date'?: string;
  'Base Obligation Date'?: string;
  'Description': string;
  generated_internal_id: string;
}

interface USASpendingResponse {
  results: USASpendingResult[];
  page_metadata: {
    page: number;
    hasNext: boolean;
    total: number;
  };
}

/** Get current federal fiscal year date range (Oct 1 to today). */
function getFiscalYearRange(): { start_date: string; end_date: string } {
  const now = new Date();
  const year = now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    start_date: `${year}-10-01`,
    end_date: now.toISOString().split('T')[0],
  };
}

export async function ingestUSASpending(env: Env): Promise<{ processed: number; matched: number }> {
  const dateRange = getFiscalYearRange();
  let page = 1;
  let hasNext = true;
  let totalProcessed = 0;
  let totalMatched = 0;

  while (hasNext) {
    const body = {
      filters: {
        keywords: SEARCH_KEYWORDS,
        time_period: [dateRange],
        award_type_codes: ['A', 'B', 'C', 'D'], // contracts only
      },
      fields: [
        'Award ID', 'Recipient Name', 'Award Amount',
        'Awarding Agency', 'Base Obligation Date', 'Description',
        'generated_internal_id',
      ],
      page,
      limit: 100,
      sort: 'Base Obligation Date',
      order: 'desc',
    };

    const resp = await fetch(USASPENDING_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => 'no body');
      throw new Error(`USASpending API error: ${resp.status} ${resp.statusText} - ${errBody.substring(0, 500)}`);
    }

    const rawText = await resp.text();
    let data: USASpendingResponse;
    try {
      data = JSON.parse(rawText) as USASpendingResponse;
    } catch {
      throw new Error(`USASpending API returned non-JSON: ${rawText.substring(0, 500)}`);
    }
    totalProcessed += data.results.length;

    // Batch prepare inserts
    const stmts: D1PreparedStatement[] = [];

    for (const r of data.results) {
      const desc = r['Description'] || '';
      const title = ''; // USASpending doesn't have a separate title
      const match = matchKeywords(title, desc);

      // Re-validate with word-boundary matching (USASpending's search is broader)
      if (!match.matched) continue;

      totalMatched++;

      const id = r.generated_internal_id;
      const amount = r['Award Amount'] || r['Total Obligation'] || 0;
      const awardDate = r['Base Obligation Date'] || r['Award Date'] || '';
      const url = `https://www.usaspending.gov/award/${id}/`;

      stmts.push(
        env.DB.prepare(
          `INSERT OR REPLACE INTO contracts
           (id, award_id, contractor, amount_dollars, amount_display, platform, agency, award_date, description, usaspending_url, keyword_matched)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          r['Award ID'] || '',
          r['Recipient Name'] || '',
          amount,
          formatAmount(amount),
          match.platform,
          r['Awarding Agency'] || '',
          awardDate,
          desc.substring(0, 2000),
          url,
          match.keywords.join(', '),
        )
      );
    }

    // Execute batch (D1 supports up to 100 statements per batch)
    if (stmts.length > 0) {
      await env.DB.batch(stmts);
    }

    hasNext = data.page_metadata.hasNext;
    page++;
  }

  // Prune old records beyond 180-day window
  await env.DB.prepare(
    `DELETE FROM contracts WHERE award_date < CASE WHEN CAST(strftime('%m', 'now') AS INTEGER) >= 10 THEN strftime('%Y', 'now') || '-10-01' ELSE (CAST(strftime('%Y', 'now') AS INTEGER) - 1) || '-10-01' END`
  ).run();

  // Update metadata
  await env.DB.prepare(
    `INSERT OR REPLACE INTO ingest_meta (source, last_run_at, rows_processed, rows_matched, status)
     VALUES ('usaspending', datetime('now'), ?, ?, 'ok')`
  ).bind(totalProcessed, totalMatched).run();

  return { processed: totalProcessed, matched: totalMatched };
}

/**
 * Accept pre-fetched USASpending results pushed from an external script.
 * Bypasses the TLS 525 issue with Cloudflare Workers -> .gov sites.
 */
export async function pushContracts(env: Env, results: USASpendingResult[]): Promise<{ processed: number; matched: number }> {
  let totalProcessed = 0;
  let totalMatched = 0;
  const stmts: D1PreparedStatement[] = [];

  for (const r of results) {
    totalProcessed++;
    const desc = r['Description'] || '';
    const match = matchKeywords('', desc);
    if (!match.matched) continue;

    totalMatched++;
    const id = r.generated_internal_id;
    const amount = r['Award Amount'] || r['Total Obligation'] || 0;
    const awardDate = r['Base Obligation Date'] || r['Award Date'] || '';
    const url = `https://www.usaspending.gov/award/${id}/`;

    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO contracts
         (id, award_id, contractor, amount_dollars, amount_display, platform, agency, award_date, description, usaspending_url, keyword_matched)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        r['Award ID'] || '',
        r['Recipient Name'] || '',
        amount,
        formatAmount(amount),
        match.platform,
        r['Awarding Agency'] || '',
        awardDate,
        desc.substring(0, 2000),
        url,
        match.keywords.join(', '),
      )
    );

    // Batch in chunks of 50
    if (stmts.length >= 50) {
      await env.DB.batch(stmts.splice(0, 50));
    }
  }

  if (stmts.length > 0) {
    await env.DB.batch(stmts);
  }

  await env.DB.prepare(
    `DELETE FROM contracts WHERE award_date < CASE WHEN CAST(strftime('%m', 'now') AS INTEGER) >= 10 THEN strftime('%Y', 'now') || '-10-01' ELSE (CAST(strftime('%Y', 'now') AS INTEGER) - 1) || '-10-01' END`
  ).run();

  await env.DB.prepare(
    `INSERT OR REPLACE INTO ingest_meta (source, last_run_at, rows_processed, rows_matched, status)
     VALUES ('usaspending', datetime('now'), ?, ?, 'ok')`
  ).bind(totalProcessed, totalMatched).run();

  return { processed: totalProcessed, matched: totalMatched };
}
