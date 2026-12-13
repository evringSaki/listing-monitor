# listing-monitor

定时采集目标活动页的商品清单，与上一轮快照对比，只在出现新商品时推送到即时通讯渠道。

## 特性

- **采集**：解析页面直出的结构化数据；可选浏览器通道补齐分页追加条目
- **对比**：与上一轮快照做 diff（上新 / 下架 / 字段变化）；下架需连续两轮确认，避免数据抖动被误判成新上架
- **播报**：Markdown 文本，支持 PushPlus 推送；同一商品有冷却期，不会重复推送
- **校验**：完整性分级检查，数据异常时降级处理且不覆盖基线

## 运行

Node >= 18。

```bash
npm install

node src/cli.js                                  # 单轮采集
node src/cli.js --browser                        # 带浏览器通道
node src/cli.js --push --notify pushplus --notify-token <TOKEN>
node src/watch.js --interval 5 --push --notify pushplus --notify-token <TOKEN>
```

全部参数见 `node src/cli.js --help`。

## 配置

| 环境变量 | 说明 | 默认 |
| --- | --- | --- |
| `NOTIFY_CHANNEL` | 推送渠道 | `pushplus` |
| `NOTIFY_TOKEN` | 推送令牌 | — |
| `NOTIFY_MODE` | `new` 只推上新 / `change` 含变动 / `always` 每轮 | `new` |
| `NOTIFY_SUBJECT` | 播报抬头 | 目标活动 |
| `PUSH_INTERVAL` | 轮询间隔（分钟） | `5` |
| `EXPECTED_TOTAL` | 预期商品总数，0 关闭 | `0` |
| `ROUND_TIMEOUT_SEC` | 单轮硬超时（秒） | `300` |
| `NOTIFY_COOLDOWN_MIN` | 同一商品推送冷却（分钟） | `360` |

## 输出

```
data/
├── listing-latest.json        本轮结果（含 audit 校验信息）
├── listing-products-*.csv     商品明细
├── snapshots/baseline.json    基线快照（跨运行对比用）
└── push/
    ├── latest.txt             最近一条播报
    └── feed.jsonl             播报历史
```

## 部署

`deploy/` 下提供两种形态：

- `deploy/docker-compose.yml` + `Dockerfile`：容器内常驻，适合有固定出口 IP 的服务器
- `deploy/scf/`：云函数单次执行，只覆盖首屏数据

定时触发：系统 cron 调用 `watch.js`，或由外部定时服务 POST `workflow_dispatch` 触发 Actions。

## 限制

采集依赖目标的公开数据结构和页面渲染方式，页面改版会导致解析失败。此时程序标记降级、不更新基线、不误报上新，需人工确认后调整解析规则。
