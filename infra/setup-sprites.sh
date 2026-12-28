#!/usr/bin/env bash
# =============================================================================
# Mender — Idempotent Fly.io Sprites 2 Setup Script (verified for flyctl v0.5.42)
#
# Prerequisites:
#   1. Logged in via `fly auth login`
#   2. Card added in Fly Billing for $5/mo Free allowance (avoids $1 7-day expiry)
#   3. Connectors added in Fly Dashboard (Sprites -> Connectors -> Add connector),
#      with "Allow all sprites" OFF and restricted to label `mender-desk`:
#        - Google Gemini (BYOK key from aistudio.google.com)
#        - Box (OAuth on a THROWAWAY sandbox Box account — requires root_readwrite)
#        - Pinecone (BYOK key from app.pinecone.io)
#
# `mender-runner` gets ZERO connectors and ZERO lifecycle grants!
# =============================================================================
set -euo pipefail

ORG="${FLY_ORG:-personal}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "==> Checking flyctl version & auth"
fly version
fly auth whoami

echo "==> Creating 2 Sprites (2/3 Free-plan cap; 1 vCPU / 1 GB)"
fly sprites create -o "$ORG" mender-desk --label mender-desk --max-cpus 1 --max-ram-gb 1 --idle-timeout 30s --skip-console || true
fly sprites create -o "$ORG" mender-runner --label mender-runner --max-cpus 1 --max-ram-gb 1 --idle-timeout 2m --skip-console || true

echo "==> Setting hard monthly spend limits (\$2.00 desk + \$1.50 runner = \$3.50 < \$5.00 Free cap)"
fly sprites spend-limit set -o "$ORG" mender-desk 2
fly sprites spend-limit set -o "$ORG" mender-runner 1.5

echo "==> Pushing Python runner & installing dependencies BEFORE locking egress"
fly sprites exec -o "$ORG" -s mender-runner -- mkdir -p /home/sprite/mender-runner
fly sprites file push -o "$ORG" -s mender-runner \
  "$REPO_DIR/runner/requirements.txt" \
  "$REPO_DIR/runner/parser_portal.py" \
  "$REPO_DIR/runner/parser_books.py" \
  "$REPO_DIR/runner/verify_run.py" \
  "$SCRIPT_DIR/verify-isolation.sh" \
  /home/sprite/mender-runner/
fly sprites exec -o "$ORG" -s mender-runner -- sh -c \
  'chmod +x /home/sprite/mender-runner/verify-isolation.sh && (python3 -m pip install --break-system-packages -q -r /home/sprite/mender-runner/requirements.txt || python3 -m pip install -q -r /home/sprite/mender-runner/requirements.txt)'

echo "==> Locking mender-runner egress policy (denies all public internet except books.toscrape.com)"
fly sprites network-policy set -o "$ORG" mender-runner --file "$SCRIPT_DIR/runner-policy.json" --yes

echo "==> Capturing baseline green checkpoint on mender-runner"
fly sprites checkpoint create -o "$ORG" -s mender-runner --comment "baseline-runner-v1" || true

echo "==> Granting internal network access: mender-runner -> portal service on mender-desk ONLY"
fly sprites grants create -o "$ORG" runner-to-portal \
  --service portal \
  --source-label mender-runner \
  --target-label mender-desk \
  --description "Allow mender-runner to fetch the mutating demo portal without public egress" || true

echo "==> Granting least-privilege platform lifecycle capabilities: mender-desk -> mender-runner"
for cap in sprite.start sprite.exec sprite.checkpoint sprite.restore sprite.stop; do
  grant_id="desk-${cap#sprite.}"
  fly sprites grants create -o "$ORG" "$grant_id" \
    --service "$cap" \
    --source-label mender-desk \
    --target-label mender-runner \
    --description "Allow mender-desk to run ${cap} on isolated mender-runner" || true
done

echo "==> Creating Sprites 2 Automation cron on mender-desk (every 6h Africa/Lagos, sleep_if_woken)"
fly sprites automations create -o "$ORG" mender-desk mender-watch \
  --cron '0 */6 * * *' --timezone Africa/Lagos \
  --exec --after sleep_if_woken --timeout 5m \
  -- sh -c 'curl -fsS -X POST http://127.0.0.1:8080/api/internal/cron-run' || true

echo "==> Exposing mender-desk public HTTP URL"
fly sprites config update -o "$ORG" mender-desk --url-auth public

echo "==> Provisioning complete!"
fly sprites url -o "$ORG" -s mender-desk
fly sprites grants list -o "$ORG"
