import re
from dataclasses import dataclass
from datetime import datetime

MAX_LIMIT = 500


class QueryError(ValueError):
    pass


@dataclass(frozen=True)
class MessageQuery:
    chat_id: int
    min_id: int
    since: datetime | None
    limit: int


def chat_kind(entity) -> str:
    if getattr(entity, "broadcast", False):
        return "channel"
    if getattr(entity, "first_name", None) is not None:
        return "user"
    return "group"


def message_link(entity, message_id: int) -> str:
    username = getattr(entity, "username", None)
    if username:
        return f"https://t.me/{username}/{message_id}"
    return f"https://t.me/c/{entity.id}/{message_id}"


def _media_name(media) -> str | None:
    if media is None:
        return None
    name = type(media).__name__.removeprefix("MessageMedia")
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower() or None


def media_kind(message) -> str | None:
    media = getattr(message, "media", None)
    if media is None:
        return None
    for kind in ("voice", "video_note", "sticker", "video", "audio"):
        if getattr(message, kind, None):
            return kind
    if type(media).__name__ == "MessageMediaDocument":
        mime = getattr(getattr(message, "file", None), "mime_type", None) or ""
        return "image" if mime.startswith("image/") else "document"
    return _media_name(media)


def _sender_name(message) -> str | None:
    if getattr(message, "out", False):
        return "Me"
    name = _other_sender_name(message)
    # "Me" marks my own messages downstream, so nobody else may carry that name.
    if name and name.strip().lower() in ("me", "yo"):
        return f"{name} (contact)"
    return name


def _other_sender_name(message) -> str | None:
    if getattr(message, "post_author", None):
        return message.post_author
    sender = getattr(message, "sender", None)
    if sender is None:
        return None
    full_name = " ".join(part for part in (getattr(sender, "first_name", None), getattr(sender, "last_name", None)) if part)
    return full_name or getattr(sender, "title", None) or getattr(sender, "username", None)


def serialize_message(message, entity) -> dict:
    reply_to = getattr(message, "reply_to", None)
    return {
        "id": message.id,
        "date": message.date.isoformat(),
        "text": message.message or "",
        "sender": _sender_name(message),
        "views": getattr(message, "views", None),
        "forwards": getattr(message, "forwards", None),
        "reply_to": getattr(reply_to, "reply_to_msg_id", None) if reply_to else None,
        "media": media_kind(message),
        "link": message_link(entity, message.id),
    }


def _integer(params, name: str, default: int | None = None) -> int | None:
    value = params.get(name)
    if value in (None, ""):
        return default
    try:
        return int(value)
    except ValueError:
        raise QueryError(f"{name} must be an integer") from None


def parse_message_query(params) -> MessageQuery:
    chat_id = _integer(params, "chat_id")
    if chat_id is None:
        raise QueryError("chat_id is required")
    min_id = _integer(params, "min_id", 0)
    limit = _integer(params, "limit", 200)
    if min_id < 0 or limit < 1:
        raise QueryError("min_id must be >= 0 and limit >= 1")

    since = None
    if not min_id:
        raw = params.get("since")
        if not raw:
            raise QueryError("min_id or since is required")
        try:
            since = datetime.fromisoformat(raw)
        except ValueError:
            raise QueryError("since must be an ISO-8601 datetime") from None
        if since.tzinfo is None:
            raise QueryError("since must include a timezone")

    return MessageQuery(chat_id=chat_id, min_id=min_id, since=since, limit=min(limit, MAX_LIMIT))
