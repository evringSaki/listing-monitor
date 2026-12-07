# 云端常驻版：容器内自带 Chromium，无需本机 Edge、无需登录 Cookie
#
# 容器内浏览器通道可覆盖完整列表（无需登录 Cookie）
#
# 构建（在项目根目录执行）：
#   docker build -f deploy/Dockerfile -t listing-monitor .
#
# 运行：
#   docker run -d --name listing-monitor --restart always \
#     -e NOTIFY_CHANNEL=pushplus \
#     -e NOTIFY_TOKEN="你的PUSHPLUS_TOKEN" \
#     -e PUSH_INTERVAL=5 \
#     -v "$PWD/data:/app/data" \
#     listing-monitor

FROM node:20-bookworm-slim

ENV TZ=Asia/Shanghai \
    PUSH_INTERVAL=5 \
    NODE_ENV=production \
    LANG=C.UTF-8 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# 关键：不用 Debian 的 chromium（headless shell 指纹被识别，queryBabelFeeds 会 403）
# 改用 playwright 下载的完整 Chromium（完整 Chrome 内核，指纹接近真实浏览器）
RUN apt-get update && apt-get install -y --no-install-recommends \
      fonts-noto-cjk \
      fonts-noto-color-emoji \
      ca-certificates \
      tzdata \
      curl \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 \
      libcups2 libdrm2 libxkbcommon0 libxcomposite1 \
      libxdamage1 libxfixes3 libxrandr2 libgbm1 \
      libasound2 libpango-1.0-0 libcairo2 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev || npm install --omit=dev

# 下载 playwright 完整 chromium
RUN npx playwright-core install chromium --with-deps || npx playwright install chromium

COPY src ./src
COPY scripts ./scripts

RUN mkdir -p data/push data/snapshots

# 用 playwright 的 chromium，不设 CHROME_PATH（让 launchBrowser 走 channel 探测，
# 但容器里没 chrome/msedge，最终落到 playwright 内置 chromium）
CMD ["node", "src/watch.js", "--browser"]

