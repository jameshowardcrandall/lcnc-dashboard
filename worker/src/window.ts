/** Shared date window: the current federal fiscal year (starts Oct 1, UTC). */
export function fiscalYearStart(now = new Date()): string {
  const year = now.getUTCMonth() >= 9 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${year}-10-01`;
}

export function today(now = new Date()): string {
  return now.toISOString().split('T')[0];
}

/** Contracts first awarded in the current fiscal year. Older rows stay stored but are not shown. */
export function contractsFY(): string {
  return `(SELECT * FROM contracts WHERE award_date >= '${fiscalYearStart()}')`;
}

/**
 * Solicitations posted this fiscal year, plus older ones still accepting responses.
 * "active" becomes 'No' once the response deadline has passed.
 */
export function solicitationsFY(): string {
  return `(SELECT id, sol_number, title, platform, notice_type, agency, sub_agency, posted_date,
      response_deadline, archive_date,
      CASE WHEN active = 'Yes' AND (response_deadline IS NULL OR response_deadline >= '${today()}')
        THEN 'Yes' ELSE 'No' END AS active,
      naics_code, set_aside, sam_url, description, title_match, keyword_matched, pop_state, pop_city, ingested_at
    FROM solicitations
    WHERE posted_date >= '${fiscalYearStart()}' OR (active = 'Yes' AND response_deadline >= '${today()}'))`;
}
