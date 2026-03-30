import type { KeywordMatch } from './types';

interface KeywordDef {
  keyword: string;
  platform: string;
  regex: RegExp;
}

// Platform-specific keywords with word-boundary matching
// Critical: "pega" must NOT match "pegasus"/"pegasys", "creatio" must NOT match "creation"
const KEYWORD_DEFS: KeywordDef[] = [
  // Named platforms (word-boundary critical)
  { keyword: 'servicenow', platform: 'ServiceNow', regex: /\bservicenow\b/i },
  { keyword: 'appian', platform: 'Appian', regex: /\bappian\b/i },
  { keyword: 'outsystems', platform: 'OutSystems', regex: /\boutsystems\b/i },
  { keyword: 'mendix', platform: 'Mendix', regex: /\bmendix\b/i },
  { keyword: 'pega', platform: 'Pega', regex: /\bpega\b/i },
  { keyword: 'unqork', platform: 'Unqork', regex: /\bunqork\b/i },
  { keyword: 'nintex', platform: 'Nintex', regex: /\bnintex\b/i },
  { keyword: 'kissflow', platform: 'Kissflow', regex: /\bkissflow\b/i },
  { keyword: 'creatio', platform: 'Creatio', regex: /\bcreatio\b/i },
  { keyword: 'palantir', platform: 'Palantir', regex: /\bpalantir\b/i },

  // RPA platforms
  { keyword: 'uipath', platform: 'UiPath', regex: /\buipath\b/i },
  { keyword: 'automation anywhere', platform: 'Automation Anywhere', regex: /\bautomation\s+anywhere\b/i },
  { keyword: 'blue prism', platform: 'Blue Prism', regex: /\bblue\s+prism\b/i },

  // Enterprise platforms with LCNC capabilities
  { keyword: 'salesforce', platform: 'Salesforce', regex: /\bsalesforce\b/i },
  { keyword: 'oracle apex', platform: 'Oracle APEX', regex: /\boracle\s+apex\b/i },
  { keyword: 'smartsheet', platform: 'Smartsheet', regex: /\bsmartsheet\b/i },
  { keyword: 'quickbase', platform: 'Quickbase', regex: /\bquickbase\b/i },
  { keyword: 'mulesoft', platform: 'MuleSoft', regex: /\bmulesoft\b/i },
  { keyword: 'boomi', platform: 'Boomi', regex: /\bboomi\b/i },
  { keyword: 'sap', platform: 'SAP', regex: /\bSAP\b/ },
  { keyword: 'tableau', platform: 'Tableau', regex: /\btableau\b/i },
  { keyword: 'retool', platform: 'Retool', regex: /\bretool\b/i },
  { keyword: 'bizagi', platform: 'Bizagi', regex: /\bbizagi\b/i },

  // Microsoft ecosystem
  { keyword: 'power platform', platform: 'Power Platform', regex: /\bpower\s+platform\b/i },
  { keyword: 'power apps', platform: 'Power Platform', regex: /\bpower\s*apps?\b/i },
  { keyword: 'power automate', platform: 'Power Platform', regex: /\bpower\s+automate\b/i },
  { keyword: 'power bi', platform: 'Power Platform', regex: /\bpower\s+bi\b/i },
  { keyword: 'dataverse', platform: 'Power Platform', regex: /\bdataverse\b/i },

  // Generic LCNC terms
  { keyword: 'low code', platform: 'Low Code (General)', regex: /\blow[\s-]code\b/i },
  { keyword: 'no code', platform: 'No Code (General)', regex: /\bno[\s-]code\b/i },
  { keyword: 'low-code', platform: 'Low Code (General)', regex: /\blow[\s-]code\b/i },
  { keyword: 'no-code', platform: 'No Code (General)', regex: /\bno[\s-]code\b/i },
  { keyword: 'citizen developer', platform: 'Low Code (General)', regex: /\bcitizen\s+develop(er|ment|ers)\b/i },
  { keyword: 'robotic process automation', platform: 'RPA (General)', regex: /\brobotic\s+process\s+automation\b/i },
  { keyword: 'rpa', platform: 'RPA (General)', regex: /\brpa\b/i },
];

// Priority order for platform assignment when multiple keywords match
const PLATFORM_PRIORITY = [
  'Palantir', 'ServiceNow', 'Salesforce', 'SAP', 'Appian', 'Power Platform',
  'Pega', 'OutSystems', 'Mendix', 'Oracle APEX',
  'UiPath', 'Automation Anywhere', 'Blue Prism',
  'MuleSoft', 'Boomi', 'Tableau', 'Smartsheet', 'Quickbase',
  'Creatio', 'Unqork', 'Nintex', 'Kissflow', 'Bizagi', 'Retool',
  'RPA (General)', 'Low Code (General)', 'No Code (General)',
];

// False-positive phrases to strip before matching (case-insensitive)
// "Simplified Acquisition Procedures (SAP)" contains "SAP" but is not the SAP platform
const FALSE_POSITIVE_PATTERNS = [
  /simplified\s+acquisition\s+procedure[s]?\s*\(?\s*SAP\s*\)?/gi,
  /\bSAP\s+threshold/gi,
  /\bbelow\s+SAP\b/gi,
  /\babove\s+SAP\b/gi,
  /\bunder\s+SAP\b/gi,
];

/**
 * Match text against LCNC keywords using word-boundary regex.
 * Returns the best platform match and all matched keywords.
 */
export function matchKeywords(title: string, description: string): KeywordMatch {
  // Strip known false-positive phrases before matching
  let cleanTitle = title;
  let cleanDesc = description;
  for (const pat of FALSE_POSITIVE_PATTERNS) {
    cleanTitle = cleanTitle.replace(pat, '');
    cleanDesc = cleanDesc.replace(pat, '');
  }
  const fullText = `${cleanTitle} ${cleanDesc}`;
  const matchedKeywords: string[] = [];
  const matchedPlatforms = new Set<string>();
  let titleMatch = false;

  for (const def of KEYWORD_DEFS) {
    if (def.regex.test(fullText)) {
      if (!matchedKeywords.includes(def.keyword)) {
        matchedKeywords.push(def.keyword);
      }
      matchedPlatforms.add(def.platform);

      if (def.regex.test(cleanTitle)) {
        titleMatch = true;
      }
    }
  }

  if (matchedKeywords.length === 0) {
    return { matched: false, platform: '', keywords: [], titleMatch: false };
  }

  // Pick the highest-priority platform
  let bestPlatform = 'Other LCNC';
  for (const p of PLATFORM_PRIORITY) {
    if (matchedPlatforms.has(p)) {
      bestPlatform = p;
      break;
    }
  }

  return {
    matched: true,
    platform: bestPlatform,
    keywords: matchedKeywords,
    titleMatch,
  };
}

/**
 * Convert platform name to CSS tag class suffix.
 * e.g. "ServiceNow" -> "servicenow", "Power Platform" -> "power-platform"
 */
export function platformToTagClass(platform: string): string {
  return platform.toLowerCase().replace(/[()]/g, '').replace(/\s+/g, '-');
}

/**
 * Format dollar amount for display.
 * e.g. 17800000 -> "$17.8M", 122000 -> "$122K", 500 -> "$500"
 */
export function formatAmount(dollars: number): string {
  const abs = Math.abs(dollars);
  if (abs >= 1_000_000_000) return `$${(dollars / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `$${(dollars / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `$${(dollars / 1_000).toFixed(0)}K`;
  return `$${dollars.toFixed(0)}`;
}
