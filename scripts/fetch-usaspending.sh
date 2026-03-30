#!/bin/bash
# Fetch USASpending data locally and push to the Cloudflare Worker API.
# Bypasses Cloudflare Workers TLS 525 issue with .gov sites.

API_BASE="${WORKER_URL:-https://lcnc-dashboard-api.jameshowardcrandall.workers.dev}"
USA_URL="https://api.usaspending.gov/api/v2/search/spending_by_award/"

# Calculate 180-day window
END_DATE=$(date +%Y-%m-%d)
START_DATE=$(date -v-180d +%Y-%m-%d 2>/dev/null || date -d '180 days ago' +%Y-%m-%d)

KEYWORDS='["servicenow","appian","power platform","low code","no code","outsystems","mendix","pega","unqork","power apps","nintex","kissflow","creatio","low-code","no-code"]'

echo "Fetching USASpending data ($START_DATE to $END_DATE)..."

PAGE=1
ALL_RESULTS="[]"

while true; do
  BODY=$(cat <<ENDJSON
{
  "filters": {
    "keywords": $KEYWORDS,
    "time_period": [{"start_date": "$START_DATE", "end_date": "$END_DATE"}],
    "award_type_codes": ["A","B","C","D"]
  },
  "fields": ["Award ID","Recipient Name","Total Obligation","Awarding Agency","Award Date","Description","generated_internal_id"],
  "page": $PAGE,
  "limit": 100,
  "sort": "Award Date",
  "order": "desc"
}
ENDJSON
)

  echo "  Page $PAGE..."
  RESP=$(curl -s -X POST "$USA_URL" -H "Content-Type: application/json" -d "$BODY")

  # Extract results and hasNext
  RESULTS=$(echo "$RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); print(json.dumps(d.get('results',[])))" 2>/dev/null)
  HAS_NEXT=$(echo "$RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('page_metadata',{}).get('hasNext',False))" 2>/dev/null)
  COUNT=$(echo "$RESULTS" | python3 -c "import sys,json; print(len(json.load(sys.stdin)))" 2>/dev/null)

  echo "    Got $COUNT results (hasNext=$HAS_NEXT)"

  # Merge results
  ALL_RESULTS=$(python3 -c "
import sys, json
a = json.loads('''$ALL_RESULTS''')
b = json.loads(sys.stdin.read())
print(json.dumps(a + b))
" <<< "$RESULTS")

  if [ "$HAS_NEXT" != "True" ]; then
    break
  fi
  PAGE=$((PAGE + 1))
done

TOTAL=$(echo "$ALL_RESULTS" | python3 -c "import sys,json; print(len(json.load(sys.stdin)))")
echo "Total results fetched: $TOTAL"

echo "Pushing to Worker API..."
PUSH_RESP=$(curl -s -X POST "$API_BASE/api/ingest/push/contracts" \
  -H "Content-Type: application/json" \
  -d "$ALL_RESULTS")

echo "Response: $PUSH_RESP"
echo "Done!"
