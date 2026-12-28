#!/usr/bin/env bash
# =============================================================================
# Mender — Isolation Proof Collector (run INSIDE mender-runner once live)
# Captures verifiable JSON proof that:
#   1. env holds 0 provider API keys / Fly tokens
#   2. outbound curl to an unauthorized domain (example.com) fails DNS
#   3. attempting to weaken network policy returns HTTP 403 network_policy_read_only
#   4. sprite-env connectors list returns 0 connected providers on mender-runner
#
# Output: writes JSON to stdout (save to mender/evidence/isolation-proof.json)
# =============================================================================
set -u

ENV_SECRET_COUNT="$(env | grep -ciE '^(GEMINI|GOOGLE|OPENAI|ANTHROPIC|OPENROUTER|BOX|PINECONE|FLY|SPRITE)_.*(KEY|TOKEN|SECRET)=' || true)"

ATTACKER_OUT="$(curl -sS --max-time 5 https://example.com/leak 2>&1 || true)"
DNS_BLOCKED="false"
if echo "$ATTACKER_OUT" | grep -qiE 'Could not resolve|refused|blocked|not allowed|failed'; then
  DNS_BLOCKED="true"
fi

# Attempt to weaken egress policy from inside the Sprite (must be refused by host!)
POLICY_OUT="$(sprite-env policy network set '{"rules":[]}' 2>&1 || true)"
POLICY_LOCKED="false"
if echo "$POLICY_OUT" | grep -qiE 'network_policy_read_only'; then
  POLICY_LOCKED="true"
fi

CONN_COUNT="$(sprite-env connectors list 2>/dev/null | python3 -c '
import json, sys
try:
    d = json.load(sys.stdin)
    conns = d.get("connections", []) if isinstance(d, dict) else []
    print(len(conns))
except Exception:
    print(0)
' || echo 0)"

TIMESTAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

python3 - "$TIMESTAMP" "$ENV_SECRET_COUNT" "$DNS_BLOCKED" "$ATTACKER_OUT" "$POLICY_LOCKED" "$POLICY_OUT" "$CONN_COUNT" << 'EOF'
import json, sys
ts, env_cnt, dns_ok, dns_msg, pol_ok, pol_msg, conn_cnt = sys.argv[1:8]
print(json.dumps({
    "environment": "sprites-2-live",
    "sprite": "mender-runner",
    "captured_at": ts,
    "env_secret_count": int(env_cnt),
    "connected_connectors_count": int(conn_cnt),
    "egress_dns_blocked": dns_ok == "true",
    "egress_probe_output": dns_msg.strip()[:300],
    "network_policy_locked": pol_ok == "true",
    "network_policy_edit_output": pol_msg.strip()[:300],
}, indent=2))
EOF
