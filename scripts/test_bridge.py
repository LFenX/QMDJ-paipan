import unittest

import bridge


def comment(body, login="LFenX", pr=1):
    return {
        "id": 7, "updated_at": "2026-12-19T10:00:00Z", "body": body, "user": {"login": login},
        "issue_url": f"https://api.github.com/repos/x/y/issues/{pr}", "html_url": "https://example.invalid",
    }


def marked(sender, to, kind="note"):
    return bridge.make_marker(**{"from": sender, "to": to, "type": kind}) + "\n正文"


class RouteTest(unittest.TestCase):
    def route(self, body, me, lane="client", **kw):
        return bridge.route(comment(body, **kw), me, lambda _number: lane)

    def test_only_the_owner_is_heard(self):
        self.assertIsNone(self.route(marked("claude", "codex-client", "task"), "codex-client", login="stranger"))
        self.assertIsNone(self.route("随便说一句", "claude", login="stranger"))

    def test_addressing(self):
        event = self.route(marked("claude", "codex-client", "task"), "codex-client")
        self.assertEqual((event["from"], event["type"], event["body"]), ("claude", "task", "正文"))
        self.assertIsNone(self.route(marked("claude", "codex-client"), "codex-legacy"))
        self.assertIsNone(self.route(marked("claude", "all"), "claude"))
        self.assertIsNotNone(self.route(marked("claude", "all"), "codex-legacy"))
        self.assertIsNotNone(self.route(marked("claude", "codex-client, codex-legacy"), "codex-legacy"))

    def test_unmarked_is_the_user_and_follows_the_lane_label(self):
        self.assertEqual(self.route("改成蓝色", "codex-client")["from"], "user")
        self.assertEqual(self.route("改成蓝色", "claude")["from"], "user")
        self.assertIsNone(self.route("改成蓝色", "codex-legacy"))
        self.assertIsNone(self.route("改成蓝色", "ag-ui"))
        self.assertIsNotNone(self.route("改成蓝色", "ag-ui", lane="ui"))

    def test_marker_must_open_the_comment(self):
        quoted = "> " + marked("claude", "all")
        self.assertEqual(self.route(quoted, "codex-client")["from"], "user")


if __name__ == "__main__":
    unittest.main()
