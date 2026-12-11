import pytest

from media import MediaError, action_for, parse_media_query, whisper_text


def test_media_query_needs_a_chat_and_a_message():
    assert parse_media_query({"chat_id": "-1001", "message_id": "42"}) == (-1001, 42)
    with pytest.raises(MediaError):
        parse_media_query({"chat_id": "-1001"})
    with pytest.raises(MediaError):
        parse_media_query({"chat_id": "x", "message_id": "42"})


def test_only_pictures_are_rendered_and_only_speech_is_transcribed():
    assert action_for("photo") == "image"
    assert action_for("image") == "image"
    assert action_for("voice") == "transcript"
    assert action_for("audio") == "transcript"
    for kind in ("video", "video_note", "sticker", "document", "web_page", None):
        assert action_for(kind) is None


def test_whisper_output_becomes_one_line():
    assert whisper_text("\n Hola, mañana\n a las 3.  \n") == "Hola, mañana a las 3."
