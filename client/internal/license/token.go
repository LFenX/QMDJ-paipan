// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package license

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

const (
	offlineWindow  = 7 * 24 * time.Hour
	clockTolerance = 24 * time.Hour
)

type claims struct {
	Version  int    `json:"v"`
	Key      string `json:"kid"`
	UID      string `json:"uid"`
	Device   string `json:"dev"`
	Label    string `json:"label"`
	Expires  int64  `json:"exp"`
	Renew    int64  `json:"ren"`
	Issued   int64  `json:"iat"`
	Audience string `json:"aud,omitempty"`
}

var errInvalid = errors.New("许可无效，请联网重新核对")
var errOtherDevice = errors.New("许可属于其他设备")

func publicKey(value string) (ed25519.PublicKey, error) {
	raw, err := base64.StdEncoding.Strict().DecodeString(value)
	if err != nil || len(raw) != ed25519.PublicKeySize || base64.StdEncoding.EncodeToString(raw) != value {
		return nil, errors.New("许可公钥格式无效")
	}
	return ed25519.PublicKey(raw), nil
}

func verify(text, uid, device string, key ed25519.PublicKey) (claims, error) {
	body, signature, ok := strings.Cut(text, ".")
	if !ok || uid == "" || device == "" || len(key) != ed25519.PublicKeySize || strings.ContainsAny(text, "\r\n") {
		return claims{}, errInvalid
	}
	encoding := base64.RawURLEncoding.Strict()
	sig, err := encoding.DecodeString(signature)
	// Worker 签的是第一段原文，重新编码 JSON 会改变参与验签的字节。
	if err != nil || !ed25519.Verify(key, []byte(body), sig) {
		return claims{}, errInvalid
	}
	data, err := encoding.DecodeString(body)
	var c claims
	if err != nil || json.Unmarshal(data, &c) != nil || c.Audience != "" || c.Version != 1 || c.Key == "" || c.UID != uid || c.Device == "" {
		return claims{}, errInvalid
	}
	if c.Issued <= 0 || c.Renew <= c.Issued || c.Renew-c.Issued > offlineWindow.Milliseconds() || c.Expires != 0 && c.Renew > c.Expires {
		return claims{}, errInvalid
	}
	if c.Device != device {
		return claims{}, errOtherDevice
	}
	return c, nil
}

func (c claims) state(now, latest int64) string {
	if c.Expires != 0 && now >= c.Expires {
		return "expired"
	}
	if now >= c.Renew || max(latest, c.Issued)-now > clockTolerance.Milliseconds() {
		return "stale"
	}
	return "active"
}
