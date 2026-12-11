import asyncio
import json
import os

from aiohttp import web
from telethon import TelegramClient, utils
from telethon.tl.types import Channel, Chat

import bot_relay
import media
from reader import QueryError, chat_kind, media_kind, parse_message_query, serialize_message

# This service only reads. It never sends, edits, deletes or marks anything as read.
SESSION = os.environ.get("TELEGRAM_SESSION", "/data/session")
PORT = int(os.environ.get("TELEGRAM_READER_PORT", "8080"))
WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "/models/ggml-small.bin")
WHISPER_LANGUAGE = os.environ.get("WHISPER_LANGUAGE", "auto")


def make_client() -> TelegramClient:
    return TelegramClient(SESSION, int(os.environ["TELEGRAM_API_ID"]), os.environ["TELEGRAM_API_HASH"], receive_updates=False)


async def require_login(client: TelegramClient):
    if not await client.is_user_authorized():
        raise web.HTTPServiceUnavailable(
            text='{"error": "not_logged_in", "message": "Run the one-time login: docker compose run --rm -it telegram python login.py"}',
            content_type="application/json",
        )


def chat_summary(entity) -> dict:
    return {
        "id": utils.get_peer_id(entity),
        "title": entity.title,
        "kind": chat_kind(entity),
        "username": getattr(entity, "username", None),
    }


async def health(request: web.Request) -> web.Response:
    client: TelegramClient = request.app["client"]
    authorized = await client.is_user_authorized()
    me = await client.get_me() if authorized else None
    return web.json_response({"connected": client.is_connected(), "authorized": authorized, "user_id": me.id if me else None})


async def dialogs(request: web.Request) -> web.Response:
    client: TelegramClient = request.app["client"]
    await require_login(client)
    chats = [chat_summary(d.entity) async for d in client.iter_dialogs() if isinstance(d.entity, (Channel, Chat))]
    return web.json_response(chats)


async def resolve(client: TelegramClient, chat_id: int):
    try:
        return await client.get_entity(chat_id)
    except ValueError:
        # Entities are only resolvable by ID once the session has seen them in the dialog list.
        await client.get_dialogs()
        return await client.get_entity(chat_id)


def media_failure(status, message: str) -> web.HTTPException:
    return status(text=json.dumps({"error": message}), content_type="application/json")


async def media_content(request: web.Request) -> web.Response:
    client: TelegramClient = request.app["client"]
    await require_login(client)
    try:
        chat_id, message_id = media.parse_media_query(request.query)
    except media.MediaError as exc:
        raise media_failure(web.HTTPBadRequest, str(exc))
    message = await client.get_messages(await resolve(client, chat_id), ids=message_id)
    if message is None:
        raise media_failure(web.HTTPNotFound, "message not found")
    action = media.action_for(media_kind(message))
    if action is None:
        raise media_failure(web.HTTPUnsupportedMediaType, f"no picture or speech in {media_kind(message)} media")
    if (message.file.size or 0) > media.MAX_BYTES:
        raise media_failure(web.HTTPRequestEntityTooLarge, "media is larger than 25 MB")
    data = await client.download_media(message, bytes)
    try:
        if action == "image":
            result = await asyncio.to_thread(media.render_image, data)
        else:
            async with request.app["transcriber"]:
                result = await asyncio.to_thread(media.transcribe, data, WHISPER_MODEL, WHISPER_LANGUAGE)
    except media.MediaError as exc:
        raise media_failure(web.HTTPUnprocessableEntity, str(exc))
    return web.json_response(result)


async def messages(request: web.Request) -> web.Response:
    client: TelegramClient = request.app["client"]
    await require_login(client)
    try:
        query = parse_message_query(request.query)
    except QueryError as exc:
        raise web.HTTPBadRequest(text=str(exc))
    entity = await resolve(client, query.chat_id)

    if query.min_id:
        found = client.iter_messages(entity, limit=query.limit, min_id=query.min_id, reverse=True)
    else:
        found = client.iter_messages(entity, limit=query.limit, offset_date=query.since, reverse=True)
    items = [serialize_message(m, entity) async for m in found]
    return web.json_response({"chat": chat_summary(entity), "messages": items, "has_more": len(items) >= query.limit})


async def lifecycle(app: web.Application):
    client = make_client()
    await client.connect()
    app["client"] = client
    # One whisper run at a time: each one already uses every CPU core.
    app["transcriber"] = asyncio.Semaphore(1)
    config = bot_relay.relay_config(os.environ)
    relay = asyncio.create_task(bot_relay.run(*config)) if config else None
    yield
    if relay:
        relay.cancel()
    await client.disconnect()


def build_app() -> web.Application:
    app = web.Application()
    app.cleanup_ctx.append(lifecycle)
    app.add_routes([web.get("/health", health), web.get("/dialogs", dialogs), web.get("/messages", messages), web.get("/media", media_content)])
    return app


if __name__ == "__main__":
    web.run_app(build_app(), host="0.0.0.0", port=PORT)
