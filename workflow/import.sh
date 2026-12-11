#!/bin/bash
# Fills workflow/assistant.json with the values in workflow/instance.json and imports it into n8n.
# Importing replaces a workflow with the same id, so this also restores a backup.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp)
trap 'rm -f "$tmp"; docker exec n8n rm -f /tmp/assistant-import.json' EXIT
python3 instance.py import assistant.json "$tmp"
docker cp -q "$tmp" n8n:/tmp/assistant-import.json
docker exec n8n n8n import:workflow --input=/tmp/assistant-import.json
echo "Imported. Open the workflow in n8n, check the credentials on each node, then publish it."
