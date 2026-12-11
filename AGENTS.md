# Working on this repository

Read [README.md](README.md) first: it explains the services, the workflow and the guards. This file covers how to change things safely.

## Ground rules

- **The sources stay read-only.** Never add anything that sends, deletes, edits or marks as read in WhatsApp, Telegram or Gmail. This includes:
  - MCP tools;
  - endpoints;
  - OAuth scopes beyond `gmail.readonly`.
- **Keep the guards.** Message, email, image and transcript text is untrusted. Anything the model returns is checked in *Apply Guards*.
  - New behavior must not let another person close, postpone, rename or reassign a task.
  - It must not let anyone write a memory fact without the owner's confirmation.
- **Never commit:**
  - `.env`, `workflow/instance.json`, `data/`, `whatsapp-data/`, `telegram-data/`;
  - any token, email address, phone number or chat ID.
  - Secrets are entered by the owner in n8n or `.env`, never pasted into a chat.
- **Language:** code, comments, commits and docs in English. Text the owner reads in Notion or Telegram is in Spanish.
- **Tests first:** write or extend a test, see it fail, then implement. Never change a test to make it pass.
- **Keep the lanes apart.** Work sources go only to the `claude` service, never to OpenRouter or the personal context. `workflow/tests/lanes.test.mjs` walks the graph from each trigger and must keep passing. A new step that both lanes share either works for both or gets a *Work Lane?* switch (condition `$('Define Window').first().json.lane`, or `$('Plan Compaction').first().json.lane` in the morning compaction, equals `work`; true branch = work).

## Changing the workflow

The live workflow is in n8n; `workflow/assistant.json` is its committed copy. With the n8n MCP server (configured in `.mcp.json`, token in `N8N_MCP_TOKEN`):

1. Before creating or modifying anything, call `get_user_preferences`.
2. Edit with `update_workflow` operations, then call `publish_workflow`. Unpublished changes don't run.
3. Run `workflow/export.sh`, then the tests, then commit `workflow/assistant.json`.
   - The node tests read the code from that file, so export before testing.

**Gotchas**
- **Node settings:** `addNode` silently drops node settings (`onError`, `executeOnce`, `alwaysOutputData`). Set them with a separate `setNodeSettings` operation, then read the node back to confirm.
- **Multiple items:** a node fed by several items runs once per item. Use `executeOnce` where one run is meant.
- **Credential IDs:** credentials are per node. A new Gmail account needs:
  - its own List/Jobs/Any?/Fetch nodes, with `ALIAS` set in its Jobs node;
  - an entry in `ALIASES` in *Plan Gmail*;
  - a `gmail:<alias>` row in `whatsapp_checkpoint`.
- **Images from the MCP Client:** the MCP Client node returns images as binary data (`binary.data_0`), not JSON. Read it with `this.helpers.getBinaryDataBuffer` in the next Code node.
- **OpenRouter calls:** need `reasoning: { enabled: false }`. Otherwise reasoning uses up `max_tokens` and the content comes back empty.
- **Chat model nodes** (*Model*, *Briefing Model*, *Compaction Model*) cannot turn reasoning off, so keep `maxTokens` high (32768). With 8192, a large run spent the whole budget on reasoning, returned nothing and failed.
- **The bot relay only receives.** `telegram/bot_relay.py` forwards bot updates to n8n; replies are sent by n8n's Telegram nodes. Keep the owner and secret checks in *Bot Update* and *Parse Bot Update*.
- **Notion:** the API is pinned to version `2025-09-03`, which uses **data source** IDs, not database IDs.
- **Notion select filters:** filtering on a select option that does not exist yet fails the whole query. Create the option first (update the data source's options, keeping every existing one), then publish the filter.
- **The claude service** gets untrusted text, so it runs Claude Code with `--tools ""`, `--strict-mcp-config` and no saved sessions. Keep it that way; its tests are in `claude/tests/`.
- **Importing** with `workflow/import.sh` deactivates the workflow. Publish it right after, or the hourly runs stop.

## Testing against real data without side effects

A manual run of *Every Hour* is a real run: it writes to Notion and moves every checkpoint (the WhatsApp and `gmail:<alias>` rows in `whatsapp_checkpoint`, and each Telegram chat's position).

**To test safely:**
1. Temporarily remove the connections that write, for example:
   - *Apply Guards → Found Items?*
   - *Any Proposals? → Create Memory Page*
   - the trigger into the briefing.
2. If needed, widen the window inside the test only.
3. Run the workflow and inspect the execution with `get_workflow_execution`.
4. Restore every change.
5. Read the workflow back and confirm it is restored before publishing, in particular that *Define Window* `since` is `={{ $json.processed_until }}`.

## Tests

```sh
node --test workflow/tests/
node --test claude/tests/
python3 -m unittest discover -s workflow/tests
docker run --rm -v "$PWD/telegram":/app -w /app ghcr.io/astral-sh/uv:python3.11-bookworm-slim \
  sh -c "uv run -q pytest -q -p no:cacheprovider; rm -rf .venv"
```

The WhatsApp service is upstream [whatsapp-mcp](https://github.com/verygoodplugins/whatsapp-mcp) at `26c6957` plus `whatsapp/fork.patch`. To change it:
1. Edit the clone in `whatsapp-mcp/` and run its tests.
2. Regenerate the patch with `git -C whatsapp-mcp add -N . && git -C whatsapp-mcp diff > whatsapp/fork.patch`.
