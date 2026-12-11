"""Hands the owner's bot messages to n8n.

n8n is not reachable from the internet, so Telegram cannot call its webhook. This loop long-polls the
Bot API and forwards each update to n8n's webhook over the compose network, with a shared secret.
It only receives: replies are sent by n8n itself.
"""

import asyncio
import json
import logging

import aiohttp

POLL_SECONDS = 50
RETRY_SECONDS = 10
log = logging.getLogger("bot_relay")


class RelayConfigError(ValueError):
    pass


def relay_config(env) -> tuple[str, str, str] | None:
    token = env.get("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        return None
    url = env.get("BOT_FORWARD_URL", "").strip()
    secret = env.get("BOT_RELAY_SECRET", "").strip()
    if not url or not secret:
        raise RelayConfigError("TELEGRAM_BOT_TOKEN needs BOT_FORWARD_URL and BOT_RELAY_SECRET")
    return token, url, secret


async def relay_batch(updates, forward, offset: int) -> tuple[int, bool]:
    # Telegram drops an update once a later offset is requested, so the offset only moves past what n8n accepted.
    for update in updates:
        try:
            await forward(update)
        except Exception:
            return offset, False
        offset = update["update_id"] + 1
    return offset, True


async def get_updates(session: aiohttp.ClientSession, token: str, offset: int) -> list:
    params = {"offset": offset, "timeout": POLL_SECONDS, "allowed_updates": json.dumps(["message", "callback_query"])}
    async with session.get(f"https://api.telegram.org/bot{token}/getUpdates", params=params, timeout=aiohttp.ClientTimeout(total=POLL_SECONDS + 15)) as response:
        body = await response.json()
    if not body.get("ok"):
        raise RuntimeError(f"getUpdates failed: {body.get('error_code')} {body.get('description')}")
    return body["result"]


async def run(token: str, url: str, secret: str) -> None:
    offset = 0
    async with aiohttp.ClientSession() as session:

        async def forward(update):
            async with session.post(url, json=update, headers={"X-Relay-Secret": secret}, timeout=aiohttp.ClientTimeout(total=30)) as response:
                response.raise_for_status()

        while True:
            try:
                offset, delivered = await relay_batch(await get_updates(session, token, offset), forward, offset)
                if not delivered:
                    log.warning("n8n did not accept a bot update; retrying")
                    await asyncio.sleep(RETRY_SECONDS)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                # Message contents are never logged.
                log.warning("bot relay error: %s", type(exc).__name__)
                await asyncio.sleep(RETRY_SECONDS)
