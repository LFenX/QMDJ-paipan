#!/usr/bin/env python3
"""PR 通讯桥：总控（Claude）与执行者（Codex、Antigravity）只通过 GitHub PR 评论沟通。

协议见 docs/protocol.md。只依赖 Python 3.9+ 标准库和已登录的 gh，不读取也不打印令牌。

  python scripts/bridge.py init   --lane client          建标签和频道 PR（幂等，由总控执行）
  python scripts/bridge.py wait   --me codex-client      阻塞等待新消息（默认最长 8 分钟）
  python scripts/bridge.py inbox  --me codex-client      立即查一次
  python scripts/bridge.py ack    --me codex-client      处理完后确认，游标前移
  python scripts/bridge.py post   --me codex-client --pr 3 --type delivery [--ref client-001] --file msg.md
  python scripts/bridge.py status --me codex-client      频道号与未确认消息
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

REPO = "LFenX/QMDJ-paipan"
OWNER = "LFenX"
LANES = {"client": "Go 客户端后端", "ui": "Go 客户端前端", "legacy": "旧 Python 客户端与 exe 优化"}
SESSIONS = {"claude": None, "codex-client": "client", "ag-ui": "ui", "codex-legacy": "legacy"}
CLAUDE_TYPES = ("task", "review", "answer", "sync", "hold", "resume", "merged", "note")
EXECUTOR_TYPES = ("ack", "pr-opened", "delivery", "question", "ask-user", "blocked", "progress", "idle")
MARKER = re.compile(r"\A\s*<!--\s*bridge\s+(\{.*?\})\s*-->")


class BridgeError(RuntimeError):
    pass


def gh(*args: str, payload: dict | None = None) -> str:
    cmd = ["gh", *args]
    if payload is not None:
        cmd += ["--input", "-"]
    done = subprocess.run(
        cmd,
        input=json.dumps(payload) if payload is not None else None,
        capture_output=True,
        encoding="utf-8",
    )
    if done.returncode:
        raise BridgeError((done.stderr or done.stdout).strip()[:500])
    return done.stdout


def api(path: str, method: str = "GET", payload: dict | None = None):
    out = gh("api", path, "-X", method, payload=payload)
    return json.loads(out) if out.strip() else None


def api_all(path: str) -> list:
    """Follow pagination by page number; `gh --paginate` would concatenate JSON arrays."""
    items, page = [], 1
    while True:
        batch = api(f"{path}{'&' if '?' in path else '?'}per_page=100&page={page}")
        items += batch
        if len(batch) < 100:
            return items
        page += 1


def make_marker(**fields) -> str:
    return "<!-- bridge " + json.dumps({"v": 1, **fields}, ensure_ascii=False, separators=(",", ":")) + " -->"


def parse_marker(body: str) -> dict | None:
    match = MARKER.match(body or "")
    if not match:
        return None
    try:
        data = json.loads(match.group(1))
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def route(comment: dict, me: str, lane_of_pr) -> dict | None:
    """Return the event when `me` should read this comment, else None.

    The repository is public, so anything not written by the owner's account is dropped here.
    All agents share that account: the marker says who speaks, no marker means the user.
    """
    if (comment.get("user") or {}).get("login") != OWNER:
        return None
    marker = parse_marker(comment.get("body", ""))
    number = int(comment["issue_url"].rsplit("/", 1)[1])
    if marker is None:
        lane = lane_of_pr(number)
        if me != "claude" and lane not in (None, SESSIONS[me]):
            return None
        sender, kind, ref = "user", "note", ""
    else:
        sender, kind, ref = marker.get("from", "?"), marker.get("type", "?"), marker.get("ref", "")
        to = [part.strip() for part in str(marker.get("to", "")).split(",")]
        if sender == me or not ({me, "all"} & set(to)):
            return None
    return {
        "key": f"{comment['id']}:{comment['updated_at']}",
        "at": comment["updated_at"],
        "pr": number,
        "from": sender,
        "type": kind,
        "ref": ref,
        "url": comment["html_url"],
        "body": MARKER.sub("", comment["body"], count=1).strip(),
    }


def state_file(me: str) -> Path:
    root = os.environ.get("QMDJ_BRIDGE_HOME") or os.environ.get("LOCALAPPDATA") or str(Path.home() / ".local/state")
    path = Path(root) / "qmdj-bridge"
    path.mkdir(parents=True, exist_ok=True)
    return path / f"{me}.json"


def load_state(me: str) -> dict:
    try:
        return json.loads(state_file(me).read_text("utf-8"))
    except (OSError, ValueError):
        return {"since": "", "seen": [], "pending": []}


def save_state(me: str, state: dict) -> None:
    target = state_file(me)
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(state, ensure_ascii=False), "utf-8")
    temp.replace(target)


def fetch(me: str) -> list[dict]:
    state = load_state(me)
    query = f"repos/{REPO}/issues/comments?sort=updated&direction=asc"
    if state["since"]:
        query += f"&since={state['since']}"
    lanes: dict[int, str | None] = {}

    def lane_of_pr(number: int) -> str | None:
        if number not in lanes:
            names = [label["name"] for label in api(f"repos/{REPO}/issues/{number}")["labels"]]
            lanes[number] = next((n[5:] for n in names if n.startswith("lane:")), None)
        return lanes[number]

    seen = set(state["seen"])
    events = [event for c in api_all(query) if (event := route(c, me, lane_of_pr)) and event["key"] not in seen]
    state["pending"] = [{"key": e["key"], "at": e["at"]} for e in events]
    save_state(me, state)
    return events


def show(events: list[dict]) -> None:
    for e in events:
        ref = f" ref={e['ref']}" if e["ref"] else ""
        print(f"BRIDGE_EVENT pr=#{e['pr']} from={e['from']} type={e['type']}{ref} at={e['at']}\n{e['url']}\n{e['body']}\n")


def channel(lane: str) -> dict | None:
    found = api(f"repos/{REPO}/pulls?state=open&head={OWNER}:bridge/{lane}")
    return found[0] if found else None


def cmd_init(args) -> None:
    lane = args.lane
    for name, color in ((f"lane:{lane}", "c96442"), ("bridge:channel", "7b879d"), ("needs-user", "e45454")):
        gh("label", "create", name, "-R", REPO, "--color", color, "--force")
    executor = next(name for name, its_lane in SESSIONS.items() if its_lane == lane)
    pull = channel(lane)
    if pull is None:
        base = api(f"repos/{REPO}/git/ref/heads/main")["object"]["sha"]
        tree = api(f"repos/{REPO}/git/commits/{base}")["tree"]["sha"]
        # GitHub refuses a PR without commits; an empty one keeps the channel free of file changes.
        commit = api(
            f"repos/{REPO}/git/commits",
            "POST",
            {"message": f"channel: {lane} (do not merge)", "tree": tree, "parents": [base]},
        )
        api(f"repos/{REPO}/git/refs", "POST", {"ref": f"refs/heads/bridge/{lane}", "sha": commit["sha"]})
        body = (
            make_marker(**{"from": "claude", "to": executor, "type": "channel"})
            + f"\n{LANES[lane]}的通信频道。**不要合并，不要关闭。**\n\n"
            "新任务和跨任务通知发在这里；某个任务的提问、交付和审查发在那个任务自己的 PR。\n\n"
            f"任务书：[`docs/lanes/{lane}.md`](https://github.com/{REPO}/blob/main/docs/lanes/{lane}.md)"
            f" · 协议：[`docs/protocol.md`](https://github.com/{REPO}/blob/main/docs/protocol.md)\n"
        )
        pull = api(
            f"repos/{REPO}/pulls",
            "POST",
            {"title": f"[lane:{lane}] 通信频道（勿合并）", "head": f"bridge/{lane}", "base": "main", "body": body, "draft": True},
        )
    api(f"repos/{REPO}/issues/{pull['number']}/labels", "POST", {"labels": [f"lane:{lane}", "bridge:channel"]})
    print(f"CHANNEL lane={lane} pr=#{pull['number']} {pull['html_url']}")


def cmd_inbox(args) -> None:
    events = fetch(args.me)
    show(events)
    if not events:
        print("BRIDGE_IDLE")


def cmd_wait(args) -> None:
    deadline = time.monotonic() + args.max_minutes * 60
    failures = 0
    while True:
        try:
            events = fetch(args.me)
            failures = 0
        except BridgeError as error:
            # A dropped connection must not end the loop; a lasting one (not signed in) must.
            failures += 1
            if failures >= 5:
                raise
            print(f"BRIDGE_RETRY {error}", file=sys.stderr)
            events = []
        if events:
            show(events)
            return
        if time.monotonic() + args.interval > deadline:
            print("BRIDGE_IDLE")
            return
        time.sleep(args.interval)


def cmd_ack(args) -> None:
    state = load_state(args.me)
    if not state["pending"]:
        print("BRIDGE_ACK 0")
        return
    count = len(state["pending"])
    state["since"] = max(item["at"] for item in state["pending"])
    # `since` is inclusive, so the keys acknowledged so far keep that second from coming back.
    state["seen"] = (state["seen"] + [item["key"] for item in state["pending"]])[-500:]
    state["pending"] = []
    save_state(args.me, state)
    print(f"BRIDGE_ACK {count}")


def cmd_post(args) -> None:
    allowed = CLAUDE_TYPES if args.me == "claude" else EXECUTOR_TYPES
    if args.type not in allowed:
        raise BridgeError(f"{args.me} 不能发 {args.type}，可用：{', '.join(allowed)}")
    to = args.to or ("claude" if args.me != "claude" else None)
    if not to:
        raise BridgeError("总控发消息必须写 --to")
    text = Path(args.file).read_text("utf-8") if args.file else args.body
    if not (text or "").strip():
        raise BridgeError("正文不能为空")
    fields = {"from": args.me, "to": to, "type": args.type}
    if args.ref:
        fields["ref"] = args.ref
    posted = api(f"repos/{REPO}/issues/{args.pr}/comments", "POST", {"body": make_marker(**fields) + "\n" + text.strip() + "\n"})
    if args.type == "ask-user":
        api(f"repos/{REPO}/issues/{args.pr}/labels", "POST", {"labels": ["needs-user"]})
    print(posted["html_url"])


def cmd_status(args) -> None:
    for lane in LANES:
        pull = channel(lane)
        print(f"CHANNEL lane={lane} pr={'#' + str(pull['number']) if pull else '未建'}")
    print(f"PENDING {len(fetch(args.me))}")


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    init = sub.add_parser("init")
    init.add_argument("--lane", choices=LANES, required=True)
    for name in ("inbox", "ack", "status", "wait", "post"):
        command = sub.add_parser(name)
        command.add_argument("--me", choices=SESSIONS, required=True)
        if name == "wait":
            command.add_argument("--interval", type=int, default=60)
            command.add_argument("--max-minutes", type=float, default=8)
        if name == "post":
            command.add_argument("--pr", type=int, required=True)
            command.add_argument("--type", required=True)
            command.add_argument("--to")
            command.add_argument("--ref")
            source = command.add_mutually_exclusive_group(required=True)
            source.add_argument("--file")
            source.add_argument("--body")
    args = parser.parse_args()
    try:
        globals()[f"cmd_{args.command}"](args)
    except BridgeError as error:
        print(f"BRIDGE_ERROR {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
