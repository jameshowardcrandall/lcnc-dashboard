import type { Env } from './types';
import { matchKeywords, formatAmount } from './keywords';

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
    `INSERT OR REPLACE INTO ingest_meta (source, last_run_at, rows_processed, rows_matched, status)
     VALUES ('usaspending', datetime('now'), ?, ?, 'ok')`
  ).bind(totalProcessed, totalMatched).run();

  return { processed: totalProcessed, matched: totalMatched };
}
