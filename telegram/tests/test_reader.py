from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from reader import QueryError, chat_kind, message_link, parse_message_query, serialize_message


class MessageMediaPhoto:
    pass


def channel(**overrides):
    values = {"id": 1234567890, "title": "Canal privado", "username": None, "broadcast": True, "megagroup": False}
    values.update(overrides)
    return SimpleNamespace(**values)


def test_private_channel_links_use_the_internal_id():
    assert message_link(channel(), 42) == "https://t.me/c/1234567890/42"


def test_public_channel_links_use_the_username():
    assert message_link(channel(username="noticias"), 42) == "https://t.me/noticias/42"


def test_chat_kind_tells_channels_from_groups():
    assert chat_kind(channel()) == "channel"
    assert chat_kind(channel(broadcast=False, megagroup=True)) == "group"
    assert chat_kind(SimpleNamespace(id=5, title="Grupo viejo")) == "group"


def test_serialized_messages_carry_text_metadata_and_link():
    message = SimpleNamespace(
        id=42,
        date=datetime(2026, 12, 9, 15, 0, tzinfo=timezone.utc),
        message="Entrega el viernes",
        views=120,
        forwards=3,
        reply_to=SimpleNamespace(reply_to_msg_id=40),
        media=MessageMediaPhoto(),
        post_author="Ana",
        sender=None,
    )
    assert serialize_message(message, channel()) == {
        "id": 42,
        "date": "2026-12-09T15:00:00+00:00",
        "text": "Entrega el viernes",
        "sender": "Ana",
        "views": 120,
        "forwards": 3,
        "reply_to": 40,
        "media": "photo",
        "link": "https://t.me/c/1234567890/42",
    }


def test_group_senders_are_named_and_empty_fields_are_null():
    sender = SimpleNamespace(first_name="Luis", last_name="Rojas", username="lrojas")
    message = SimpleNamespace(
        id=7, date=datetime(2026, 12, 9, tzinfo=timezone.utc), message="", views=None, forwards=None,
        reply_to=None, media=None, post_author=None, sender=sender,
    )
    serialized = serialize_message(message, channel(broadcast=False, megagroup=True))
    assert serialized["sender"] == "Luis Rojas"
    assert serialized["text"] == ""
    assert serialized["media"] is None
    assert serialized["reply_to"] is None


def test_query_needs_a_chat_and_a_starting_point():
    with pytest.raises(QueryError):
        parse_message_query({"min_id": "5"})
    with pytest.raises(QueryError):
        parse_message_query({"chat_id": "-1001"})


def test_query_prefers_the_last_seen_message_id():
    query = parse_message_query({"chat_id": "-1001234567890", "min_id": "99", "since": "2026-12-08T00:00:00Z"})
    assert query.chat_id == -1001234567890
    assert query.min_id == 99
    assert query.since is None


def test_query_falls_back_to_a_date_and_caps_the_limit():
    query = parse_message_query({"chat_id": "-1001", "since": "2026-12-08T00:00:00Z", "limit": "5000"})
    assert query.min_id == 0
    assert query.since == datetime(2026, 12, 8, tzinfo=timezone.utc)
    assert query.limit == 500


def test_query_rejects_malformed_values():
    for bad in ({"chat_id": "abc", "min_id": "1"}, {"chat_id": "-1", "since": "yesterday"}, {"chat_id": "-1", "min_id": "1", "limit": "0"}):
        with pytest.raises(QueryError):
            parse_message_query(bad)


def test_my_own_messages_are_sent_by_me():
    sender = SimpleNamespace(first_name="Gabriel", last_name=None, username=None)
    message = SimpleNamespace(
        id=8, date=datetime(2026, 12, 9, tzinfo=timezone.utc), message="Listo, ya lo mandé", views=None, forwards=None,
        reply_to=None, media=None, post_author=None, sender=sender, out=True,
    )
    assert serialize_message(message, channel(broadcast=False, megagroup=True))["sender"] == "Me"


class MessageMediaDocument:
    pass


def document_message(**kinds):
    values = {
        "id": 9, "date": datetime(2026, 12, 9, tzinfo=timezone.utc), "message": "", "views": None, "forwards": None,
        "reply_to": None, "media": MessageMediaDocument(), "post_author": None, "sender": None,
        "file": SimpleNamespace(mime_type="application/pdf"),
    }
    values.update(kinds)
    return SimpleNamespace(**values)


def test_documents_are_named_by_what_they_contain():
    assert serialize_message(document_message(voice=object()), channel())["media"] == "voice"
    assert serialize_message(document_message(video=object()), channel())["media"] == "video"
    assert serialize_message(document_message(video=object(), video_note=object()), channel())["media"] == "video_note"
    assert serialize_message(document_message(sticker=object()), channel())["media"] == "sticker"
    assert serialize_message(document_message(audio=object()), channel())["media"] == "audio"
    assert serialize_message(document_message(file=SimpleNamespace(mime_type="image/png")), channel())["media"] == "image"
    assert serialize_message(document_message(), channel())["media"] == "document"


def test_only_my_own_messages_are_labelled_me():
    impostor = SimpleNamespace(
        id=8, date=datetime(2026, 12, 9, tzinfo=timezone.utc), message="Ya terminé la tarea", views=None, forwards=None,
        reply_to=None, media=None, post_author=None, out=False, sender=SimpleNamespace(first_name="Me", last_name=None, username=None),
    )
    assert serialize_message(impostor, channel(broadcast=False, megagroup=True))["sender"] == "Me (contact)"
