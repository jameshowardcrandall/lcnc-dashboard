export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  AI: Ai;
  INGEST_API_KEY: string; // Worker secret, required for every POST
}

export interface KeywordMatch {
  matched: boolean;
  platform: string;
  keywords: string[];
  titleMatch: boolean;
}

export interface ContractRow {
  id: string;
  award_id: string;
  contractor: string;
  amount_dollars: number;
  amount_display: string;
  platform: string;
  agency: string;
  award_date: string;
  description: string | null;
  usaspending_url: string | null;
  keyword_matched: string | null;
}

export interface SolicitationRow {
  id: string;
  sol_number: string | null;
  title: string;
  platform: string;
  notice_type: string | null;
  agency: string;
  sub_agency: string | null;
  posted_date: string;
  response_deadline: string | null;
  archive_date: string | null;
  active: string;
  naics_code: string | null;
  set_aside: string | null;
  sam_url: string | null;
  description: string | null;
  title_match: number;
  keyword_matched: string | null;
  pop_state: string | null;
  pop_city: string | null;
}

export interface DocRow {
  id: number;
  solicitation_id: string;
  filename: string;
  r2_key: string;
  file_size: number | null;
  content_type: string | null;
  summary: string | null;
  extracted_text: string | null;
}
