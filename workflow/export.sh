#!/bin/bash
# Saves the live workflow to workflow/assistant.json with personal values replaced by placeholders.
# Usage: workflow/export.sh [workflow id]; the id defaults to the one already in assistant.json.
set -euo pipefail
cd "$(dirname "$0")"
id=${1:-$(python3 -c 'import json; print(json.load(open("assistant.json"))["id"])')}
tmp=$(mktemp)
trap 'rm -f "$tmp"; docker exec n8n rm -f /tmp/assistant-export.json' EXIT
docker exec n8n n8n export:workflow --id="$id" --output=/tmp/assistant-export.json >/dev/null
docker cp -q n8n:/tmp/assistant-export.json "$tmp"
python3 instance.py export "$tmp" assistant.json
echo "Saved workflow/assistant.json"
