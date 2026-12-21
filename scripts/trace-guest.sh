#!/usr/bin/env bash
# Trace one guest end to end through the HTTP API and print the rows written to each table.
#   BASE=http://localhost:3000 DB=./data/briefed.db scripts/trace-guest.sh
set -euo pipefail
BASE=${BASE:-http://localhost:3000}; DB=${DB:-./data/briefed.db}; SLUG=${SLUG:-harbor-lofts}
j() { python3 -c "import sys,json; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }
q() { echo; echo "\$ $1"; sqlite3 -header -column "$DB" "$1"; }

echo "1. create";  A=$(curl -s -X POST "$BASE/api/attempts" -H 'content-type: application/json' \
  -d "{\"buildingSlug\":\"$SLUG\",\"guestName\":\"Trace Guest\",\"reservationRef\":\"TRACE-$(date +%s)\",\"checkIn\":\"$(date +%Y-%m-%d)\",\"checkOut\":\"$(date -v+3d +%Y-%m-%d 2>/dev/null || date -d '+3 days' +%Y-%m-%d)\",\"guestsCount\":2}")
T=$(echo "$A" | j "d['token']"); echo "   token $T"
V=$(curl -s "$BASE/api/attempts/$T"); IDS=$(echo "$V" | j "' '.join(x['id'] for x in d['questions'])")
echo "2. answer every question (option 0)"; for id in $IDS; do
  curl -s -o /dev/null -X PUT "$BASE/api/attempts/$T/answers/$id" -H 'content-type: application/json' -d '{"selectedIndices":[0]}'; done
echo "3. reload: $(curl -s "$BASE/api/attempts/$T" | j "f\"{len(d['answers'])} of {len(d['questions'])} answers restored, status {d['status']}\"")"
echo "4. submit: $(curl -s -X POST "$BASE/api/attempts/$T/submit" | j "f\"{d['status']} {d['result']['percentDisplay']}% passed={d['result']['passed']}\"")"
R=$(curl -s -X POST "$BASE/api/attempts/$T/retake"); T2=$(echo "$R" | j "d['token']"); echo "5. retake: new token $T2"

AID=$(sqlite3 "$DB" "select id from attempts where token='$T'")
q "select a.id, a.status, a.percent, a.passed, a.previous_attempt_id, a.rule_version_id, json_array_length(a.question_ids) as n_questions from attempts a where a.guest_name='Trace Guest' and (a.token='$T' or a.token='$T2')"
q "select question_id, selected_indices, score, answered_at from answers where attempt_id='$AID' limit 5"
q "select id, building_id, substr(content_hash,1,12) as hash, fetched_at from rule_versions where id=(select rule_version_id from attempts where id='$AID')"
q "select id, outcome, provider, approved, review, rejected, created_at from generation_runs where rule_version_id=(select rule_version_id from attempts where id='$AID') order by created_at desc limit 2"
q "select id, status, section, substr(stem,1,60) as stem from questions where id in (select question_id from answers where attempt_id='$AID') limit 3"
q "select id, slug, name from buildings where id=(select building_id from attempts where id='$AID')"
