#!/bin/bash
# The bridge only listens on 127.0.0.1 and only accepts loopback Host headers,
# so the MCP server must share its network namespace; running both here also
# lets the restart policy recover the pair whenever either one dies.
set -u
cd /data

whatsapp-bridge &
python /app/main.py &

trap 'kill $(jobs -p) 2>/dev/null' TERM INT
wait -n
status=$?
kill $(jobs -p) 2>/dev/null
wait
exit "$status"
