FROM node:24-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl openssl unzip \
    && apt-get clean
WORKDIR /app
COPY scripts/call-review-runtime/package.json scripts/call-review-runtime/package-lock.json ./
COPY prisma ./prisma
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund && ./node_modules/.bin/prisma generate \
    && npm prune --omit=dev --ignore-scripts --no-audit --no-fund
RUN curl -fsSL --retry 3 https://github.com/ggml-org/llama.cpp/releases/download/b6500/llama-b6500-bin-ubuntu-x64.zip -o /tmp/llama.zip \
    && echo '716803084e565fe779bc2d01ea576c418be141f8fabac97509bc6d7c3cd786b2  /tmp/llama.zip' | sha256sum -c - \
    && unzip -q /tmp/llama.zip -d /opt/llama \
    && curl -fsSL --retry 3 https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/ebb2015119c907b064c512bf053e945850b5875f/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf -o /opt/call-review.gguf \
    && echo '1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32  /opt/call-review.gguf' | sha256sum -c -

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libcurl4 libgomp1 openssl \
    && apt-get clean
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /opt/llama/build/bin /opt/llama
COPY --from=build /opt/call-review.gguf /opt/call-review.gguf
COPY server/callRepairReview.js server/spokenQuestionMatch.js server/callbackSpokenNumber.js ./server/
COPY scripts/run-self-hosted-call-review.js scripts/start-self-hosted-call-review.sh ./scripts/
USER node
CMD ["bash", "scripts/start-self-hosted-call-review.sh"]
