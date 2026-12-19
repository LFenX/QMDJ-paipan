// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package account

import (
	"bytes"
	"encoding/base64"
	"errors"
	"slices"
	"strconv"
	"strings"
)

const MaxAvatar = 64 * 1024

var avatarPresets = presets()

func presets() []string {
	result := []string{
		"fiora-0", "fiora-1", "fiora-2", "fiora-3", "fiora-4", "fiora-5", "fiora-6", "fiora-7",
		"fiora-8", "fiora-9", "fiora-10", "fiora-11", "fiora-12", "fiora-13", "fiora-14",
		"huaji-1", "huaji-18", "huaji-33", "huaji-34", "huaji-36",
	}
	for _, species := range []string{"cat", "bear", "bunny", "fox", "panda", "frog", "chick", "pig"} {
		for variant := 1; variant <= 5; variant++ {
			result = append(result, "lg-"+species+"-"+strconv.Itoa(variant))
		}
	}
	for index := 1; index <= 40; index++ {
		result = append(result, "lorelei-"+strconv.Itoa(index))
	}
	return result
}

var avatarTypes = map[string][]byte{
	"image/png":  []byte("\x89PNG\r\n\x1a\n"),
	"image/jpeg": {0xff, 0xd8, 0xff},
	"image/gif":  []byte("GIF8"),
	"image/webp": []byte("RIFF"),
}

func CheckAvatar(value string) error {
	if len(value) > MaxAvatar {
		return errors.New("头像图片太大，请换一张小一点的图片")
	}
	if slices.Contains(avatarPresets, value) {
		return nil
	}
	kind, data, ok := strings.Cut(strings.TrimPrefix(value, "data:"), ";base64,")
	magic, known := avatarTypes[kind]
	if !strings.HasPrefix(value, "data:") || !ok || !known {
		return errors.New("头像只能是内置头像，或 PNG、JPEG、GIF、WebP 图片")
	}
	decoded, err := base64.StdEncoding.DecodeString(data)
	// RIFF 也可以是音频或视频，必须再核对 WebP 的文件标识。
	if err != nil || !bytes.HasPrefix(decoded, magic) || kind == "image/webp" && (len(decoded) < 12 || string(decoded[8:12]) != "WEBP") {
		return errors.New("头像图片内容和格式对不上，请换一张图片")
	}
	return nil
}
