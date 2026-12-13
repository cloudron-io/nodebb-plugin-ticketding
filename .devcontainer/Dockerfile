FROM node:24.24.0-trixie

# renovate: datasource=github-releases depName=mikefarah/yq
ARG YQ_VERSION=v4.54.3

RUN apt-get update && apt-get install -y redis-tools && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL "https://github.com/mikefarah/yq/releases/download/${YQ_VERSION}/yq_linux_$(dpkg --print-architecture)" -o /usr/local/bin/yq && chmod +x /usr/local/bin/yq
RUN mkdir -p /home/node/dev && chown node:node /home/node/dev
