import asyncio

import pytest

from bot_relay import RelayConfigError, relay_batch, relay_config


def test_the_relay_is_off_without_a_bot_token():
    assert relay_config({}) is None
    assert relay_config({"TELEGRAM_BOT_TOKEN": ""}) is None


def test_a_bot_token_needs_where_to_forward_and_the_shared_secret():
    env = {"TELEGRAM_BOT_TOKEN": "1:abc", "BOT_FORWARD_URL": "http://n8n:5678/webhook/telegram-bot", "BOT_RELAY_SECRET": "s3cret"}
    assert relay_config(env) == ("1:abc", "http://n8n:5678/webhook/telegram-bot", "s3cret")
    for missing in ("BOT_FORWARD_URL", "BOT_RELAY_SECRET"):
        with pytest.raises(RelayConfigError):
            relay_config({**env, missing: ""})


def test_updates_are_forwarded_in_order_and_confirmed_one_by_one():
    forwarded = []

    async def forward(update):
        forwarded.append(update["update_id"])

    updates = [{"update_id": 10}, {"update_id": 11}]
    assert asyncio.run(relay_batch(updates, forward, 0)) == (12, True)
    assert forwarded == [10, 11]
    assert asyncio.run(relay_batch([], forward, 12)) == (12, True)


def test_a_failed_forward_keeps_that_update_for_the_next_attempt():
    async def forward(update):
        if update["update_id"] == 11:
            raise RuntimeError("n8n is restarting")

    updates = [{"update_id": 10}, {"update_id": 11}, {"update_id": 12}]
    assert asyncio.run(relay_batch(updates, forward, 0)) == (11, False)
