// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package account

import (
	"encoding/base64"
	"strings"
	"testing"
)

func picture(kind, raw string) string {
	return "data:image/" + kind + ";base64," + base64.StdEncoding.EncodeToString([]byte(raw))
}

func TestCheckAvatar(t *testing.T) {
	distinct := map[string]bool{}
	for _, key := range avatarPresets {
		distinct[key] = true
	}
	if len(distinct) != 100 {
		t.Fatalf("内置头像共 %d 个", len(distinct))
	}
	for _, good := range []string{"fiora-0", "fiora-14", "huaji-36", "lg-cat-1", "lg-pig-5", "lorelei-1", "lorelei-40",
		picture("png", "\x89PNG\r\n\x1a\nrest"), picture("jpeg", "\xff\xd8\xffrest"),
		picture("gif", "GIF89a"), picture("webp", "RIFF\x00\x00\x00\x00WEBPVP8 ")} {
		if err := CheckAvatar(good); err != nil {
			t.Error(err)
		}
	}
	for _, bad := range []string{"", "fiora-15", "huaji-2", "lg-cat-0", "lg-pig-6", "lg-bird-1", "lorelei-0", "lorelei-41", "lorelei-03",
		"data:image/png;base64,!", "https://example.com/photo.png", picture("svg+xml", "<svg/>"), picture("png", "GIF89a"), picture("webp", "RIFF"), picture("webp", "RIFF0000WAVE"), picture("gif", "GIF89a"+strings.Repeat("a", MaxAvatar))} {
		if CheckAvatar(bad) == nil {
			t.Fatal("应拒绝不合规的头像")
		}
	}
}
