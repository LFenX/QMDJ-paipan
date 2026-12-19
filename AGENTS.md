# 给 Agent 的须知

先读 `docs/rules.md`、`docs/contract.md`、`docs/protocol.md`，再读自己那条线的任务书 `docs/lanes/<线>.md`。

- **黄金样本是唯一标准。** 结果对不上就改代码，不要改 `golden/` 或 `data/`。
- 只改自己那条线的目录：`client` 线是 `client/`（除 `client/web/`）和 `cloud/`；`ui` 线是 `client/web/`；`legacy` 线是 `legacy/`。任务书另外写明的目录按任务书，例如 `docs/lanes/android.md`。`python/`、`docs/`、`golden/`、`data/`、`scripts/` 归总控，要改先发 `question`。
- 一个 PR 做一件事。提交信息用英文祈使句，正文说明原因。
- 不引入 cgo：`CGO_ENABLED=0` 必须能编译。
- 面向用户的文字用简体中文；代码注释只写“为什么”。
- 只能停掉自己启动的进程。不要动这台电脑上的其他服务、防火墙、开机启动项。
- 这是公开仓库，`docs/protocol.md` 最后一节的保密要求对每次提交都有效。
