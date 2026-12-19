# QMDJ 排盘

温氏奇门遁甲（时家、飞星九宫、中五寄坤二）排盘。这个仓库同时推进三件事：

| 目录 | 内容 | 负责 |
|---|---|---|
| `python/` | 可直接调用的 Python 排盘接口（单文件，函数 / 命令行 / HTTP） | Claude |
| `client/`、`cloud/` | Go + WebView2 新客户端、邮箱登录服务 | Codex（`client` 线） |
| `client/web/` | 新客户端的前端页面 | Antigravity（`ui` 线） |
| `legacy/` | 原 PyQt6 客户端 SpaDigiX 1.0.7 及其 exe 的优化 | Codex（`legacy` 线） |

## 先读

1. [`docs/rules.md`](docs/rules.md)：排盘规则与已定决策。**以源码行为为准**
2. [`docs/contract.md`](docs/contract.md)：三种实现共用的输入输出约定
3. [`docs/protocol.md`](docs/protocol.md)：Claude、Codex、Antigravity 通过 PR 沟通的协议
4. [`docs/lanes/`](docs/lanes)：三条线的任务书；前后端接口见 [`docs/client-api.md`](docs/client-api.md)

## 判定对错的依据

- [`golden/`](golden)：由原 exe 的字节码直接跑出的标准结果，1080 种局时组合全覆盖
- [`data/calendar_1900_2100.json`](data/calendar_1900_2100.json)：1900–2100 年精确到分的交节时刻（北京时间）与农历月表。交节时刻由 `scripts/gen_solar_terms.py` 生成

任何实现和黄金样本不一致，都是实现错了。不要改样本去迁就代码。
