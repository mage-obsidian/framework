#!/usr/bin/env bash
set -euo pipefail

REPO="${1:-mage-obsidian/framework}"
REVIEWER_LOGIN="${2:-$(gh api user --jq .login)}"
REVIEWER_ID="$(gh api "users/${REVIEWER_LOGIN}" --jq .id)"

[[ "$REVIEWER_ID" =~ ^[0-9]+$ ]] || { echo "invalid reviewer id for ${REVIEWER_LOGIN}" >&2; exit 1; }

RULESET_NAME="Protect master"
RULESET_ID="$(gh api "repos/${REPO}/rulesets" --jq ".[] | select(.name == \"${RULESET_NAME}\") | .id" | head -n 1)"

if [[ -n "$RULESET_ID" ]]; then
    RULESET_METHOD="PUT"
    RULESET_PATH="repos/${REPO}/rulesets/${RULESET_ID}"
else
    RULESET_METHOD="POST"
    RULESET_PATH="repos/${REPO}/rulesets"
fi

gh api \
    --method "$RULESET_METHOD" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "$RULESET_PATH" \
    --input - <<'JSON'
{
  "name": "Protect master",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [
    {
      "actor_id": 5,
      "actor_type": "RepositoryRole",
      "bypass_mode": "always"
    }
  ],
  "conditions": {
    "ref_name": {
      "include": ["refs/heads/master"],
      "exclude": []
    }
  },
  "rules": [
    {
      "type": "deletion"
    },
    {
      "type": "non_fast_forward"
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          { "context": "Monorepo consistency" },
          { "context": "PHP packages (PHP 8.3)" },
          { "context": "PHP packages (PHP 8.4)" },
          { "context": "PHP packages (PHP 8.5)" },
          { "context": "PHP static analysis" },
          { "context": "Engine (Node 20)" },
          { "context": "Engine (Node 22)" },
          { "context": "Engine (Node 24)" },
          { "context": "Engine lint and format" },
          { "context": "Core island harness" },
          { "context": "Vite harness" }
        ]
      }
    }
  ]
}
JSON

gh api \
    --method PATCH \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "repos/${REPO}" \
    --input - <<'JSON'
{
  "security_and_analysis": {
    "secret_scanning": {
      "status": "enabled"
    },
    "secret_scanning_push_protection": {
      "status": "enabled"
    }
  }
}
JSON

gh api \
    --method PUT \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "repos/${REPO}/environments/release" \
    --input - <<JSON
{
  "wait_timer": 0,
  "prevent_self_review": false,
  "reviewers": [
    {
      "type": "User",
      "id": ${REVIEWER_ID}
    }
  ]
}
JSON
