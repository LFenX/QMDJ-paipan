package license

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
)

type memory struct{ data []byte }

func (d *memory) Load() ([]byte, error) { return bytes.Clone(d.data), nil }
func (d *memory) Save(v []byte) error   { d.data = bytes.Clone(v); return nil }
func (d *memory) Clear() error          { d.data = nil; return nil }

type backend struct {
	t            *testing.T
	cfg          Config
	files        map[string]*memory
	private      ed25519.PrivateKey
	now          time.Time
	uid          string
	state        string
	signedIn     bool
	requests, me int
	usage        [][]day
}

func fixture(t *testing.T) *backend {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	b := &backend{t: t, private: priv, files: map[string]*memory{}, uid: "account-a", signedIn: true, state: "active", now: time.Date(2026, 12, 20, 12, 0, 0, 0, beijing)}
	b.cfg = Config{Mode: "enforce", OS: "windows", Version: "0.2.0", PublicKey: base64.StdEncoding.EncodeToString(pub), Store: func(name string) account.Store {
		if b.files[name] == nil {
			b.files[name] = &memory{}
		}
		return b.files[name]
	}}
	return b
}

func (b *backend) open() *Manager {
	cfg := b.cfg
	cfg.Now = func() time.Time { return b.now }
	m, err := New(b, cfg)
	if err != nil {
		b.t.Fatal(err)
	}
	return m
}

func (b *backend) SignedIn() bool { return b.signedIn }
func (b *backend) UID() string {
	if !b.signedIn {
		return ""
	}
	return b.uid
}
func (b *backend) Status(context.Context) account.State {
	b.me++
	return account.State{SignedIn: b.signedIn}
}
func (b *backend) Authorized(_ context.Context, uid, method, path string, in any) (json.RawMessage, error) {
	b.requests++
	if uid != b.uid || uid == "" || method != "POST" {
		b.t.Fatal("核对账号不符")
	}
	body := in.(map[string]any)
	d := body["device"].(device)
	if d.Name != "Windows 电脑" || !deviceFormat.MatchString(d.ID) || d.Version != b.cfg.Version {
		b.t.Fatal("设备信息不符")
	}
	if path == "/v1/license/check" {
		days, _ := body["usage"].([]day)
		b.usage = append(b.usage, days)
		if len(body) > 2 || body["key"] != nil {
			b.t.Fatal("核对参数异常")
		}
	} else if path != "/v1/license/activate" || body["key"] == nil || body["usage"] != nil {
		b.t.Fatal("激活参数异常")
	}
	response := map[string]any{"state": b.state, "token": "", "owner": false, "tail": ""}
	switch b.state {
	case "offline":
		return nil, errors.New("离线")
	case "404":
		return nil, &account.Error{Code: "not_found", Status: 404}
	case "html":
		return []byte("<!doctype html>"), nil
	case "invalid":
		return []byte(`{"state":"active","token":"invalid","owner":true}`), nil
	case "denied":
		return nil, &account.Error{Code: "key_bound", Status: 409}
	case "full":
		response["state"] = "missing"
		response["problem"] = "激活码的设备数已满"
	case "owner", "active", "reject-usage", "forged":
		if b.state == "reject-usage" && body["usage"] != nil {
			return nil, &account.Error{Code: "bad_request", Status: 400}
		}
		c := claims{Version: 1, Key: "key", UID: b.uid, Device: d.ID, Issued: b.now.UnixMilli(), Renew: b.now.Add(offlineWindow).UnixMilli(), Label: "测试"}
		response["state"], response["tail"] = "active", "K7MNP"
		if b.state == "owner" {
			c.Key = "owner"
			response["owner"] = true
		}
		if b.state == "forged" {
			response["owner"] = true
		}
		response["token"] = sign(b.t, b.private, c)
	}
	return json.Marshal(response)
}

func TestPerAccountAndDevice(t *testing.T) {
	b := fixture(t)
	m := b.open()
	ctx := t.Context()
	if m.Access() != "license_required" {
		t.Fatal("本机未激活")
	}
	s, err := m.Activate(ctx, rand.Text())
	if err != nil || s.State != "active" || s.Owner || s.Tail != "K7MNP" || m.Access() != "" {
		t.Fatal("激活失败")
	}
	m.RecordAPI()
	m.RecordChart()
	b.signedIn = false
	m.Sync()
	if m.Access() != "sign_in_required" {
		t.Fatal("退出未拦截")
	}
	b.signedIn = true
	b.uid = "account-b"
	b.state = "missing"
	before := b.requests
	code := rand.Text()
	if err := m.request(ctx, &code, "account-a"); err == nil || before != b.requests {
		t.Fatal("切换账号后发送了上一个账号提交的激活码")
	}
	if m.Check(ctx, true).State != "missing" || m.Access() != "license_required" {
		t.Fatal("账号串用")
	}
	b.uid = "account-a"
	b.state = "offline"
	m = b.open()
	if m.Check(ctx, true).State != "active" || m.Access() != "" {
		t.Fatal("没有保留上次登录的许可")
	}
	other := m.config.Store("device.dat")
	_ = other.Save([]byte("dev-replacement"))
	if b.open().Access() != "license_required" {
		t.Fatal("不能挪到其他设备")
	}
}

func TestRefreshScheduleAndErrors(t *testing.T) {
	b := fixture(t)
	m := b.open()
	ctx := t.Context()
	m.Check(ctx, true)
	b.now = b.now.Add(focusCheck - time.Second)
	m.Check(ctx, true)
	if b.requests != 1 {
		t.Fatal("五分钟内重复核对")
	}
	b.now = b.now.Add(time.Second)
	m.Check(ctx, false)
	if b.requests != 1 {
		t.Fatal("普通核对过早")
	}
	m.Check(ctx, true)
	if b.requests != 2 {
		t.Fatal("聚焦未核对")
	}
	b.now = b.now.Add(normalCheck - time.Second)
	m.Check(ctx, false)
	if b.requests != 2 {
		t.Fatal("普通核对过早")
	}
	b.now = b.now.Add(time.Second)
	for _, state := range []string{"404", "html", "offline", "invalid"} {
		b.state = state
		before := b.requests
		if s := m.Check(ctx, false); s.State != "active" || s.Owner || s.Problem == "" || b.requests != before+1 {
			t.Error(state)
		}
		b.now = b.now.Add(retryCheck - time.Second)
		m.Check(ctx, true)
		if b.requests != before+1 {
			t.Fatal("重试过早")
		}
		b.now = b.now.Add(time.Second)
	}
	b.state = "revoked"
	if s := m.Check(ctx, false); s.State != "revoked" || s.Tail != "" || s.Owner || b.open().Access() != "license_required" {
		t.Fatal("收回未生效")
	}
	b.state = "full"
	b.now = b.now.Add(focusCheck)
	if s := m.Check(ctx, true); s.State != "missing" || s.Problem != "激活码的设备数已满" {
		t.Fatal("设备数已满的提示丢失")
	}
}

func TestOfflineAndClockRollback(t *testing.T) {
	b := fixture(t)
	m := b.open()
	ctx := t.Context()
	m.Check(ctx, true)
	b.state = "offline"
	b.now = b.now.Add(offlineWindow - time.Millisecond)
	if m.Check(ctx, true).State != "active" {
		t.Fatal("离线未满七天")
	}
	b.now = b.now.Add(time.Millisecond)
	if m.Status().State != "stale" || m.Access() != "license_required" {
		t.Fatal("七天后需核对")
	}
	b.state = "active"
	b.now = b.now.Add(retryCheck)
	if m.Check(ctx, true).State != "active" {
		t.Fatal("联网未恢复")
	}
	b.now = b.now.Add(2 * 24 * time.Hour)
	if err := m.Flush(); err != nil {
		t.Fatal(err)
	}
	b.now = b.now.Add(-25 * time.Hour)
	m = b.open()
	if m.Status().State != "stale" || m.Check(ctx, false).State != "active" {
		t.Fatal("重启后回拨应先联网核对")
	}
}

func TestRetryUsage(t *testing.T) {
	b := fixture(t)
	m := b.open()
	ctx := t.Context()
	m.Check(ctx, true)
	m.Observe(Activity{true, b.now})
	b.now = b.now.Add(time.Second)
	m.Observe(Activity{true, b.now})
	m.RecordChart()
	m.RecordAPI()
	b.state = "offline"
	b.now = b.now.Add(normalCheck)
	if m.Check(ctx, false).State != "active" {
		t.Fatal("上传失败影响许可")
	}
	m = b.open()
	b.now = b.now.Add(normalCheck)
	b.state = "reject-usage"
	if m.Check(ctx, false).State != "active" || len(b.usage) != 4 || len(b.usage[3]) != 0 {
		t.Fatal("上报异常后应仍核对")
	}
	b.now = b.now.Add(normalCheck)
	b.state = "active"
	m.Check(ctx, false)
	want := []day{{"2026-12-20", 1, 1, 1}}
	for _, i := range []int{1, 2, 4} {
		if !reflect.DeepEqual(b.usage[i], want) {
			t.Fatal("重传值不一致")
		}
	}
}

func TestOldWorkerAndOwner(t *testing.T) {
	b := fixture(t)
	b.uid = ""
	ctx := t.Context()
	m := b.open()
	for range 2 {
		if s := m.Check(ctx, true); s.State != "missing" || s.Problem != "暂时连不上激活服务" {
			t.Fatal("不能猜测旧账号编号")
		}
	}
	if b.requests != 0 || b.me != 1 {
		t.Fatal("旧版响应重试过早")
	}
	b.now = b.now.Add(retryCheck)
	m.Check(ctx, false)
	if b.me != 2 {
		t.Fatal("未按时重试")
	}
	b.uid = "account-a"
	b.state = "forged"
	if s := m.Check(ctx, true); s.Owner || s.State == "active" {
		t.Fatal("身份必须由签名确认")
	}
	b.state = "owner"
	b.now = b.now.Add(retryCheck)
	if s := m.Check(ctx, false); !s.Owner || s.Tail != "" || s.State != "active" {
		t.Fatal("管理员应直接激活")
	}
	dev, err := New(b, Config{})
	if err != nil || dev.Access() != "" || dev.Check(ctx, true).State != "off" {
		t.Fatal("开发版不应强制激活")
	}
	if _, err := New(b, Config{Mode: "enforce", Store: b.cfg.Store}); err == nil {
		t.Fatal("缺少公钥不能启用正式限制")
	}
}
