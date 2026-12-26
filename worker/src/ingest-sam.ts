import type { Env } from './types';

/**
 * Accept pre-filtered SAM.gov solicitations pushed from an external script.
 * Bypasses Worker CPU time limits for the 200+MB CSV parse.
 * With snapshot=true the rows are the complete current list, so any stored
 * solicitation missing from it is marked inactive.
 */
export async function pushSolicitations(env: Env, rows: any[], snapshot = false): Promise<{ processed: number; matched: number }> {
  let processed = 0;
  let matched = 0;
  const stmts: D1PreparedStatement[] = [];
  const started = await env.DB.prepare("SELECT datetime('now') as t").first<{ t: string }>();

  for (const r of rows) {
    processed++;
    matched++;

    stmts.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO solicitations
         (id, sol_number, title, platform, notice_type, agency, sub_agency,
          posted_date, response_deadline, archive_date, active, naics_code,
          set_aside, sam_url, description, title_match, keyword_matched,
          pop_state, pop_city)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        r.id,
        r.sol_number || null,
        r.title || '',
        r.platform || 'Low Code',
        r.notice_type || null,
        r.agency || '',
        r.sub_agency || null,
        r.posted_date || null,
        r.response_deadline || null,
        r.archive_date || null,
        r.active || 'Yes',
        r.naics_code || null,
        r.set_aside || null,
        r.sam_url || '',
        r.description ? r.description.substring(0, 4000) : null,
        r.title_match || 0,
        r.keyword_matched || '',
        r.pop_state || null,
        r.pop_city || null,
      )
    );

    if (stmts.length >= 50) {
      await env.DB.batch(stmts.splice(0, 50));
    }
  }

  if (stmts.length > 0) {
    await env.DB.batch(stmts);
  }

  if (snapshot && rows.length > 0 && started) {
    await env.DB.prepare(
      `UPDATE solicitations SET active = 'No' WHERE active = 'Yes' AND ingested_at < ?`
    ).bind(started.t).run();
  }

  await env.DB.prepare(
    `INSERT OR REPLACE INTO ingest_meta (source, last_run_at, rows_processed, rows_matched, status)
     VALUES ('sam_gov', datetime('now'), ?, ?, 'ok')`
  ).bind(processed, matched).run();

  return { processed, matched };
}
