FROM golang:1.26-bookworm AS bridge
WORKDIR /src
COPY whatsapp-bridge/go.mod whatsapp-bridge/go.sum ./
RUN go mod download
COPY whatsapp-bridge/ ./
RUN CGO_ENABLED=1 go build -o /out/whatsapp-bridge .

FROM debian:bookworm-slim AS whisper
ARG WHISPER_CPP_VERSION=v1.9.6
RUN apt-get update && apt-get install -y --no-install-recommends build-essential cmake ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN curl -fsSL "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/${WHISPER_CPP_VERSION}.tar.gz" | tar xz --strip-components=1
# GGML_NATIVE tunes for the build host's CPU, which is also where this image runs.
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=ON -DGGML_OPENMP=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
 && cmake --build build -j --target whisper-cli \
 && cp build/bin/whisper-cli /usr/local/bin/whisper-cli

FROM ghcr.io/astral-sh/uv:python3.11-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /usr/local/bin/whisper-cli /usr/local/bin/whisper-cli
WORKDIR /app
COPY whatsapp-mcp-server/pyproject.toml whatsapp-mcp-server/uv.lock ./
RUN uv sync --frozen --no-install-project
COPY whatsapp-mcp-server/ ./
COPY --from=bridge /out/whatsapp-bridge /usr/local/bin/whatsapp-bridge
COPY --from=entrypoint entrypoint.sh /usr/local/bin/entrypoint.sh
RUN useradd -m -u 1000 app && mkdir /data && chown app:app /data
USER app
ENV PATH=/app/.venv/bin:$PATH
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
