FROM ghcr.io/astral-sh/uv:python3.11-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /usr/local/bin/whisper-cli /usr/local/bin/whisper-cli
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY reader.py media.py bot_relay.py app.py login.py ./
RUN useradd -m -u 1000 app && mkdir /data && chown app:app /data
USER app
ENV PATH=/app/.venv/bin:$PATH
CMD ["python", "app.py"]
