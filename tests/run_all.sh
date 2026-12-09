#!/bin/bash
# Runs the whole local test suite (no live Supabase is touched).
#   demo site   -> /tmp/ghpages/reading-competition      on :8766 (tests add ?demo=1)
#   live-mode   -> /tmp/ghpages_live/reading-competition on :8767 (config.js points at the mock)
#   ONLY="ui_username_mock sql_test" ./run_all.sh   runs just those
#   mock Supabase (PGlite) on :54321, admin-users Edge Function under deno on :8000
set -u
cd "$(dirname "$0")"
T=$(pwd); SITE=$T/../site
DENO=${DENO:-$(command -v deno || echo $HOME/.deno/bin/deno)}
rm -rf /tmp/ghpages /tmp/ghpages_live; mkdir -p /tmp/ghpages /tmp/ghpages_live out
cp -r "$SITE" /tmp/ghpages/reading-competition && rm -f /tmp/ghpages/reading-competition/config.js
cp -r "$SITE" /tmp/ghpages_live/reading-competition && rm -f /tmp/ghpages_live/reading-competition/config.js
printf 'window.MCRC_CONFIG = { SUPABASE_URL: "https://mockproj.supabase.co", SUPABASE_ANON_KEY: "mock-public-key-not-real-0123456789" };\n' > /tmp/ghpages_live/reading-competition/config.js
pids=()
start() { "$@" >>/tmp/mcrc_bg.log 2>&1 & pids+=($!); }
cleanup() { for p in "${pids[@]}"; do kill $p 2>/dev/null; done; }
trap cleanup EXIT
: > /tmp/mcrc_bg.log
start python3 -m http.server 8766 --bind 127.0.0.1 --directory /tmp/ghpages
start python3 -m http.server 8767 --bind 127.0.0.1 --directory /tmp/ghpages_live
restart_backend() {
  [ -n "${MOCKPID:-}" ] && kill $MOCKPID 2>/dev/null; [ -n "${FNPID:-}" ] && kill $FNPID 2>/dev/null; sleep 1
  node mock_supabase.mjs >>/tmp/mcrc_bg.log 2>&1 & MOCKPID=$!; pids+=($MOCKPID)
  SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=mock-public-key-not-real-0123456789 SUPABASE_SERVICE_ROLE_KEY=mock-service-key-not-real-0123456789 \
    SITE_URL=http://127.0.0.1:8767/reading-competition/ "$DENO" run -A --quiet ../supabase/functions/admin-users/index.ts >>/tmp/mcrc_bg.log 2>&1 & FNPID=$!; pids+=($FNPID)
  for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:54321/mock/log && curl -s -o /dev/null -X OPTIONS http://127.0.0.1:8000/ && return 0; sleep 1; done
  echo "backend did not start"; return 1
}
declare -A RES
runone() { local name=$1; shift; if [ -n "${ONLY:-}" ] && [[ " $ONLY " != *" $name "* ]]; then return; fi; echo "===== $name"; "$@" > "out/$name.log" 2>&1; local rc=$?
  local f=$(grep -cE '(^| )FAIL' "out/$name.log"); local pz=$(grep -cE '(^| )PASS' "out/$name.log")
  tail -3 "out/$name.log"; RES[$name]="rc=$rc pass=$pz fail=$f"; }
runone sql_test node sql_test.mjs
runone assign_roles_test node assign_roles_test.mjs
runone setup_test node setup_test.mjs
runone multi_round_test node multi_round_test.mjs
runone closed_round_test node closed_round_test.mjs
runone pieces_test node pieces_test.mjs
runone export_test node export_test.mjs
runone compare_export python3 compare_export.py
runone ui_smoke python3 ui_smoke.py
runone ui_flow python3 ui_flow.py
runone ui_setup python3 ui_setup.py
runone ui_rounds python3 ui_rounds.py
runone ui_pieces python3 ui_pieces.py
runone ui_closed_round python3 ui_closed_round.py
runone ui_landing_static python3 ui_landing_static.py   # static 2026 results + Facebook post section (own server on :8768)
for t in ui_live_mock ui_email_mock ui_login_email_mock ui_username_mock ui_pieces_live ${EXTRA_LIVE:-}; do if [ -n "${ONLY:-}" ] && [[ " $ONLY " != *" $t "* ]]; then continue; fi; restart_backend && runone $t python3 $t.py; done
echo; echo "===== SUMMARY"; for k in "${!RES[@]}"; do echo "$k: ${RES[$k]}"; done | sort
