import type { Env } from './types';
import { matchKeywords } from './keywords';

const SAM_CSV_URL =
  'https://sam.gov/api/prod/fileextractservices/v1/api/download/Contract%20Opportunities/datagov/ContractOpportunitiesFullCSV.csv?privacy=Public';

const R2_KEY = 'sam-csv/ContractOpportunitiesFullCSV.csv';

// CSV column indices (0-based) based on the header row
const COL = {
  NoticeId: 0,
  Title: 1,
  SolNumber: 2,
  Agency: 3,
  SubTier: 5,
  PostedDate: 9,
  Type: 10,
  ArchiveDate: 13,
  SetAside: 15,
  ResponseDeadLine: 16,
  NaicsCode: 17,
  PopCity: 20,
  PopState: 21,
  Active: 24,
  Link: 45,
  Description: 46,
} as const;

/**
 * Phase 1: Download SAM.gov CSV to R2 (streaming, no memory buffering)
 */
export async function downloadSamCsvToR2(env: Env): Promise<void> {
  const resp = await fetch(SAM_CSV_URL, { redirect: 'follow' });
  if (!resp.ok || !resp.body) {
    throw new Error(`SAM.gov CSV download failed: ${resp.status}`);
  }
  await env.BUCKET.put(R2_KEY, resp.body, {
    httpMetadata: { contentType: 'text/csv' },
  });
}

/**
 * Phase 2: Stream-parse CSV from R2, filter for LCNC keywords, upsert to D1.
 * Uses streaming to handle the 200+MB CSV without loading it all into memory.
 */
export async function parseSamCsvAndIngest(env: Env): Promise<{ processed: number; matched: number }> {
  const obj = await env.BUCKET.get(R2_KEY);
  if (!obj || !obj.body) {
    throw new Error('SAM CSV not found in R2. Run download phase first.');
  }

  // Fiscal year cutoff: Oct 1 of current FY
  const now = new Date();
  const fyYear = now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
  const cutoffStr = `${fyYear}-10-01`;

  let processed = 0;
  let matched = 0;
  const batchSize = 50;
  let stmts: D1PreparedStatement[] = [];

  // Stream-parse: read chunks, decode latin-1, split into lines
  const reader = obj.body.getReader();
  const decoder = new TextDecoder('latin1');
  let remainder = '';
  let isFirstLine = true;

  while (true) {
    const { done, value } = await reader.read();
    if (done && !remainder) break;

    const chunk = done ? remainder : remainder + decoder.decode(value, { stream: true });
    const lines = chunk.split('\n');

    // Last element may be incomplete — save as remainder
    remainder = done ? '' : (lines.pop() || '');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      // Skip header row
      if (isFirstLine) { isFirstLine = false; continue; }

      const fields = parseCSVLine(line);
      if (fields.length < 47) continue; // malformed row

      processed++;

      const noticeId = stripQuotes(fields[COL.NoticeId]);
      const title = stripQuotes(fields[COL.Title]);
      const description = stripQuotes(fields[COL.Description]);
      const active = stripQuotes(fields[COL.Active]);
      const postedDateRaw = stripQuotes(fields[COL.PostedDate]);

      // Parse posted date and check 180-day window
      const postedDate = parseDate(postedDateRaw);
      if (!postedDate || postedDate < cutoffStr) continue;

      // Keyword matching
      const match = matchKeywords(title, description);
      if (!match.matched) continue;

      matched++;

      const solNumber = stripQuotes(fields[COL.SolNumber]);
      const agency = stripQuotes(fields[COL.Agency]);
      const subTier = stripQuotes(fields[COL.SubTier]);
      const noticeType = stripQuotes(fields[COL.Type]);
      const archiveDate = parseDate(stripQuotes(fields[COL.ArchiveDate]));
      const responseDeadline = parseDate(stripQuotes(fields[COL.ResponseDeadLine]));
      const naicsCode = stripQuotes(fields[COL.NaicsCode]);
      const setAside = stripQuotes(fields[COL.SetAside]);
      const link = stripQuotes(fields[COL.Link]);
      const popCity = stripQuotes(fields[COL.PopCity]);
      const popState = stripQuotes(fields[COL.PopState]);

      const samUrl = link || `https://sam.gov/opp/${noticeId}/view`;

      stmts.push(
        env.DB.prepare(
          `INSERT OR REPLACE INTO solicitations
           (id, sol_number, title, platform, notice_type, agency, sub_agency,
            posted_date, response_deadline, archive_date, active, naics_code,
            set_aside, sam_url, description, title_match, keyword_matched,
            pop_state, pop_city)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          noticeId,
          solNumber || null,
          title,
          match.platform,
          noticeType || null,
          agency,
          subTier || null,
          postedDate,
          responseDeadline || null,
          archiveDate || null,
          active || 'Yes',
          naicsCode || null,
          setAside || null,
          samUrl,
          description ? description.substring(0, 4000) : null,
          match.titleMatch ? 1 : 0,
          match.keywords.join(', '),
          popState || null,
          popCity || null,
        )
      );

      // Flush batch
      if (stmts.length >= batchSize) {
        await env.DB.batch(stmts);
        stmts = [];
      }
    }

    if (done) break;
  }

  // Flush remaining
  if (stmts.length > 0) {
    await env.DB.batch(stmts);
  }

  // Prune old records
  await env.DB.prepare(
    `DELETE FROM solicitations WHERE posted_date < CASE WHEN CAST(strftime('%m', 'now') AS INTEGER) >= 10 THEN strftime('%Y', 'now') || '-10-01' ELSE (CAST(strftime('%Y', 'now') AS INTEGER) - 1) || '-10-01' END`
  ).run();

  // Update metadata
  await env.DB.prepare(
    `INSERT OR REPLACE INTO ingest_meta (source, last_run_at, rows_processed, rows_matched, status)
     VALUES ('sam_gov', datetime('now'), ?, ?, 'ok')`
  ).bind(processed, matched).run();

  return { processed, matched };
}

/**
 * Parse a single CSV line, handling quoted fields with embedded commas and quotes.
 */
function parseCSVLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        current += ch;
        i++;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
        i++;
      } else if (ch === ',') {
        fields.push(current);
        current = '';
        i++;
      } else {
        current += ch;
        i++;
      }
    }
  }
  fields.push(current);
  return fields;
}

function stripQuotes(s: string): string {
  if (s && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/""/g, '"');
  }
  return s || '';
}

/**
 * Parse various date formats into YYYY-MM-DD.
 * Handles: "2026-03-28 21:28:13.694-04", "2026-03-28", "03/28/2026", etc.
 */
/**
 * Accept pre-filtered SAM.gov solicitations pushed from an external script.
 * Bypasses Worker CPU time limits for the 200+MB CSV parse.
 */
export async function pushSolicitations(env: Env, rows: any[]): Promise<{ processed: number; matched: number }> {
  let processed = 0;
  let matched = 0;
  const stmts: D1PreparedStatement[] = [];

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

  await env.DB.prepare(
    `DELETE FROM solicitations WHERE posted_date < CASE WHEN CAST(strftime('%m', 'now') AS INTEGER) >= 10 THEN strftime('%Y', 'now') || '-10-01' ELSE (CAST(strftime('%Y', 'now') AS INTEGER) - 1) || '-10-01' END`
  ).run();

  await env.DB.prepare(
    `INSERT OR REPLACE INTO ingest_meta (source, last_run_at, rows_processed, rows_matched, status)
     VALUES ('sam_gov', datetime('now'), ?, ?, 'ok')`
  ).bind(processed, matched).run();

  return { processed, matched };
}

function parseDate(raw: string): string | null {
  if (!raw) return null;
  // Try ISO-ish format first (most common in SAM CSV)
  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  // Try MM/DD/YYYY
  const usMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (usMatch) {
    return `${usMatch[3]}-${usMatch[1].padStart(2, '0')}-${usMatch[2].padStart(2, '0')}`;
  }
  return null;
}
