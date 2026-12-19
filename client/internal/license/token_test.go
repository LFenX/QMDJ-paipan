package license

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func sign(t *testing.T, key ed25519.PrivateKey, c claims) string {
	t.Helper()
	data, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	body := base64.RawURLEncoding.EncodeToString(data)
	return body + "." + base64.RawURLEncoding.EncodeToString(ed25519.Sign(key, []byte(body)))
}

func TestVerify(t *testing.T) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	key, err := publicKey(base64.StdEncoding.EncodeToString(pub))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := publicKey(""); err == nil {
		t.Fatal("缺少公钥")
	}
	issued := time.Now().UnixMilli()
	c := claims{Version: 1, Key: "id", UID: "account", Device: "dev-test", Issued: issued, Renew: issued + offlineWindow.Milliseconds()}
	raw := sign(t, priv, c)
	got, err := verify(raw, c.UID, c.Device, key)
	if err != nil || got != c {
		t.Fatal("有效许可没有通过")
	}
	body, sig, _ := strings.Cut(raw, ".")
	changed, _ := base64.RawURLEncoding.DecodeString(sig)
	changed[0] ^= 1
	for _, tc := range []struct{ text, uid, device string }{
		{raw, "other", c.Device}, {raw, c.UID, "dev-other"},
		{body + "." + base64.RawURLEncoding.EncodeToString(changed), c.UID, c.Device},
		{raw + "=", c.UID, c.Device}, {"", c.UID, c.Device},
	} {
		if _, err := verify(tc.text, tc.uid, tc.device, key); err == nil {
			t.Error("接受了无效签名或不匹配的许可")
		}
	}
	if _, err := verify(raw, c.UID, c.Device, nil); err == nil {
		t.Fatal("缺少公钥仍接受许可")
	}
	c.Renew++
	if _, err := verify(sign(t, priv, c), c.UID, c.Device, key); err == nil {
		t.Fatal("允许了超过七天的离线期")
	}
}

func TestValidity(t *testing.T) {
	issued := time.Now().UnixMilli()
	c := claims{Issued: issued, Renew: issued + offlineWindow.Milliseconds()}
	if c.state(c.Renew-1, issued) != "active" || c.state(c.Renew, issued) != "stale" {
		t.Fatal("离线期限有误")
	}
	if c.state(issued, issued+clockTolerance.Milliseconds()+1) != "stale" {
		t.Fatal("系统时钟回拨时需要联网")
	}
	c.Expires = issued + time.Hour.Milliseconds()
	c.Renew = c.Expires
	if c.state(c.Expires, issued) != "expired" {
		t.Fatal("许可到期后仍可用")
	}
}
