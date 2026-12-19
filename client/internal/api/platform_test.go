package api

import "testing"

func TestAppPlatform(t *testing.T) {
	for _, tc := range []struct {
		want string
		opts []Option
	}{
		{"windows", nil},
		{"windows", []Option{WithPlatform("windows")}},
		{"windows", []Option{WithPlatform("linux")}},
		{"android", []Option{WithPlatform("android")}},
	} {
		base := testServer(t, "", &memoryStore{})
		s, err := Start(base.version, base.accounts, base.assets, base.updates, tc.opts...)
		if err != nil {
			t.Fatal(err)
		}
		got := expect(t, send(s, "app", nil), 200, "")
		if err := s.Close(); err != nil {
			t.Fatal(err)
		}
		if got["platform"] != tc.want || got["version"] != base.version || got["account_service_configured"] != false {
			t.Fatal(got)
		}
	}
}
