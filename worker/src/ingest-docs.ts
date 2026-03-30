import type { Env } from './types';

/**
 * Fetch and store documents for a specific SAM.gov opportunity.
 * Downloads attachments to R2, extracts text, generates AI summaries.
 */
export async function ingestOpportunityDocs(
  env: Env,
  solicitationId: string,
): Promise<{ files: number; summarized: number }> {
  // First check if the solicitation exists in our DB
  const sol = await env.DB.prepare(
    'SELECT id, title, sam_url FROM solicitations WHERE id = ?'
  ).bind(solicitationId).first();

  if (!sol) {
    throw new Error(`Solicitation ${solicitationId} not found in database`);
  }

  // Try multiple SAM.gov API endpoints to find opportunity resources
  const urls = [
    `https://sam.gov/api/prod/opps/v1/by-opp-id/${solicitationId}`,
    `https://sam.gov/api/prod/opps/v2/opportunities/${solicitationId}`,
    `https://sam.gov/api/prod/opps/v2/opportunities/${solicitationId}/resources`,
  ];

  let data: any = null;
  let lastError = '';

  for (const url of urls) {
    try {
      const resp = await fetch(url, {
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; LCNC-Dashboard/1.0)',
        },
      });
      if (resp.ok) {
        const text = await resp.text();
        try {
          data = JSON.parse(text);
          break;
        } catch {
          lastError = `Non-JSON response from ${url}`;
        }
      } else {
        lastError = `${resp.status} from ${url}`;
      }
    } catch (e: any) {
      lastError = `${e.message} from ${url}`;
    }
  }

  if (!data) {
    throw new Error(`Could not fetch opportunity details: ${lastError}`);
  }

  return await processResources(env, solicitationId, data);
}

async function processResources(
  env: Env,
  solicitationId: string,
  data: any,
): Promise<{ files: number; summarized: number }> {
  // Extract resource/attachment URLs from the response
  const resources = extractResourceUrls(data);

  let filesStored = 0;
  let summarized = 0;

  for (const resource of resources) {
    try {
      // Download the file
      const fileResp = await fetch(resource.url, { redirect: 'follow' });
      if (!fileResp.ok || !fileResp.body) continue;

      const r2Key = `docs/${solicitationId}/${resource.filename}`;
      const contentType = fileResp.headers.get('content-type') || resource.contentType || 'application/octet-stream';
      const body = await fileResp.arrayBuffer();

      // Store in R2
      await env.BUCKET.put(r2Key, body, {
        httpMetadata: { contentType },
      });

      filesStored++;

      // Extract text for summarization
      let extractedText = '';
      if (contentType.includes('pdf')) {
        extractedText = extractTextFromPdf(new Uint8Array(body));
      } else if (contentType.includes('text') || contentType.includes('html')) {
        extractedText = new TextDecoder().decode(body);
      } else if (contentType.includes('word') || contentType.includes('docx')) {
        extractedText = '[Word document — text extraction requires additional processing]';
      }

      // Generate AI summary if we have text
      let summary: string | null = null;
      if (extractedText.length > 100) {
        try {
          summary = await generateSummary(env, resource.filename, extractedText);
          summarized++;
        } catch (e) {
          console.error(`AI summary failed for ${resource.filename}:`, e);
        }
      }

      // Store in DB
      await env.DB.prepare(
        `INSERT OR REPLACE INTO opportunity_docs
         (solicitation_id, filename, r2_key, file_size, content_type, summary, extracted_text)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        solicitationId,
        resource.filename,
        r2Key,
        body.byteLength,
        contentType,
        summary,
        extractedText ? extractedText.substring(0, 50000) : null,
      ).run();

    } catch (e) {
      console.error(`Failed to process ${resource.filename}:`, e);
    }
  }

  return { files: filesStored, summarized };
}

interface ResourceInfo {
  url: string;
  filename: string;
  contentType?: string;
}

function extractResourceUrls(data: any): ResourceInfo[] {
  const resources: ResourceInfo[] = [];

  // Handle various SAM.gov API response formats
  // Walk through common response structures
  const candidates = [
    data?.resourceLinks,
    data?.resources,
    data?.attachments,
    data?.opportunityData?.resourceLinks,
    data?.data?.resourceLinks,
    data?.data?.resources,
    data?.data?.attachments,
    data?.opportunityData?.attachments,
    data?.relatedOpportunity?.resourceLinks,
  ];

  for (const items of candidates) {
    if (Array.isArray(items) && items.length > 0) {
      for (const item of items) {
        const url = item.url || item.resourceUrl || item.downloadUrl || item.uri || item.link;
        const filename = item.name || item.fileName || item.filename || item.title || item.resourceName || 'unknown';
        if (url) {
          resources.push({ url, filename, contentType: item.contentType || item.mimeType });
        }
      }
      if (resources.length > 0) break;
    }
  }

  return resources;
}

/**
 * Basic PDF text extraction — pulls text between stream markers.
 */
function extractTextFromPdf(bytes: Uint8Array): string {
  const text: string[] = [];
  const str = new TextDecoder('latin1').decode(bytes);

  const btRegex = /BT\s([\s\S]*?)ET/g;
  let match;
  while ((match = btRegex.exec(str)) !== null) {
    const block = match[1];
    const tjRegex = /\(([^)]*)\)\s*Tj/g;
    let tjMatch;
    while ((tjMatch = tjRegex.exec(block)) !== null) {
      text.push(tjMatch[1]);
    }
    const tjArrayRegex = /\[([^\]]*)\]\s*TJ/g;
    let tjArrMatch;
    while ((tjArrMatch = tjArrayRegex.exec(block)) !== null) {
      const innerText = tjArrMatch[1].replace(/\(([^)]*)\)/g, '$1').replace(/-?\d+/g, '');
      text.push(innerText);
    }
  }

  return text.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Generate a concise summary of a document using Workers AI.
 */
async function generateSummary(env: Env, filename: string, text: string): Promise<string> {
  const truncated = text.substring(0, 4000);

  const response = await env.AI.run('@cf/meta/llama-3.1-8b-instruct' as any, {
    messages: [
      {
        role: 'system',
        content: 'You are an analyst summarizing federal government procurement documents. Be concise and focus on: what is being procured, requirements, evaluation criteria, timeline, and set-aside status. Output 3-5 bullet points.',
      },
      {
        role: 'user',
        content: `Summarize this document "${filename}" from a federal solicitation:\n\n${truncated}`,
      },
    ],
    max_tokens: 500,
  });

  return (response as any).response || JSON.stringify(response);
}
