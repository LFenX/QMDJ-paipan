package license

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/LFenX/QMDJ-paipan/client/internal/account"
)

type deviceFile struct {
	account.Store
	loads, failures, saves int
	readOnly               bool
}

func (f *deviceFile) Load() ([]byte, error) {
	f.loads++
	if f.loads <= f.failures {
		return nil, errors.New("无法解密")
	}
	return f.Store.Load()
}

func (f *deviceFile) Save(data []byte) error {
	f.saves++
	if f.readOnly {
		return errors.New("存储空间不足")
	}
	return f.Store.Save(data)
}

func (b *backend) deviceFile() *deviceFile {
	store := b.cfg.Store
	file := &deviceFile{Store: store("device.dat")}
	b.cfg.Store = func(name string) account.Store {
		if name == "device.dat" {
			return file
		}
		return store(name)
	}
	return file
}

func TestRetryDeviceRead(t *testing.T) {
	b := fixture(t)
	first := b.open()
	first.Check(t.Context(), false)
	file := b.deviceFile()
	file.failures = 1
	restarted := b.open()
	if file.loads != 2 || file.saves != 0 || restarted.device.ID != first.device.ID {
		t.Fatal("一次解密失败不应更换设备编号")
	}
	if restarted.Check(t.Context(), true).State != "active" || b.requests != 1 {
		t.Fatal("重试后应沿用原许可")
	}
}

func TestReplaceUnreadableDevice(t *testing.T) {
	for _, reason := range []string{"解密失败", "格式损坏"} {
		t.Run(reason, func(t *testing.T) {
			b := fixture(t)
			b.state = "owner"
			first := b.open()
			first.Check(t.Context(), false)
			file := b.deviceFile()
			if reason == "解密失败" {
				file.failures = 2
			} else {
				b.files["device.dat"].data = []byte("broken")
			}
			m := b.open()
			if file.loads != 2 || file.saves != 1 || !deviceFormat.MatchString(m.device.ID) || m.device.ID == first.device.ID {
				t.Fatal("两次失败后应生成并保存新编号")
			}
			if s := m.Status(); s.State != "missing" || s.Owner || s.Label != "" || s.Tail != "" || m.Access() != "license_required" {
				t.Fatal("更换编号后不应沿用旧许可")
			}
			b.state = "full"
			if s := m.Check(t.Context(), false); s.State != "missing" || s.Problem != "激活码的设备数已满" || b.requests != 2 {
				t.Fatal("新设备应立即联网核对并遵守设备名额限制")
			}
			if b.open().device.ID != m.device.ID || file.saves != 1 {
				t.Fatal("重启后应复用已保存的新编号")
			}
		})
	}
}

func TestUnsavedDeviceStaysLocal(t *testing.T) {
	b := fixture(t)
	first := b.open()
	first.saved.Usage.row(b.now).Seconds = 4
	first.saved.Usage.Total = 10
	first.Check(t.Context(), false)
	file := b.deviceFile()
	file.failures, file.readOnly = 2, true
	m := b.open()
	if file.saves != 1 || !deviceFormat.MatchString(m.device.ID) || m.device.ID == first.device.ID {
		t.Fatal("无法保存时仍应有临时编号")
	}
	if m.Status().Usage != (Usage{Today: 4, Total: 10}) {
		t.Fatal("临时编号仍可显示本机时长")
	}
	for _, uid := range []string{b.uid, "", "account-b"} {
		b.uid = uid
		b.now = b.now.Add(normalCheck)
		if s := m.Check(t.Context(), true); s.State != "missing" || s.Problem != deviceProblem || m.Access() != "license_required" {
			t.Fatal("存储失败时应保留提示并限制排盘")
		}
		var problem *account.Error
		if _, err := m.Activate(t.Context(), rand.Text()); !errors.As(err, &problem) || problem.Code != "storage_error" || problem.Message != deviceProblem {
			t.Fatal("激活应明确提示设备编号未保存")
		}
		if m.Flush() != nil || b.requests != 1 || b.me != 0 {
			t.Fatal("临时编号不能联网核对、激活或阻塞更新")
		}
	}
	b.uid = "account-a"
	if restored := b.open(); restored.device.ID != first.device.ID || restored.Status().State != "active" {
		t.Fatal("临时编号不应覆盖可恢复的旧设备和许可")
	}
}

func TestUsageAfterDeviceChange(t *testing.T) {
	b := fixture(t)
	ctx := t.Context()
	for _, uid := range []string{"account-a", "account-b"} {
		b.uid = uid
		m := b.open()
		m.saved.Usage.row(b.now.AddDate(0, 0, -1)).Seconds = 80
		m.saved.Usage.row(b.now).Seconds = 20
		m.saved.Usage.Total = 100
		m.RecordChart()
		m.RecordAPI()
		m.Check(ctx, false)
	}
	b.files["device.dat"].data = []byte("broken")
	b.signedIn = false
	replacement := b.open().device.ID
	// 新编号已经写好，模拟还没有打开任何账号记录就退出。
	b.signedIn = true
	for _, uid := range []string{"account-a", "account-b"} {
		b.uid = uid
		m := b.open()
		st := m.Status()
		if m.device.ID != replacement || st.State != "missing" || st.Usage != (Usage{Today: 20, Total: 100}) {
			t.Fatal("新编号应保留本机时长并等待核对")
		}
		if m.Check(ctx, true).State != "active" || len(b.usage[len(b.usage)-1]) != 0 {
			t.Fatal("新编号不能补传旧设备数据")
		}
		m.Observe(Activity{true, b.now})
		b.now = b.now.Add(2 * time.Second)
		m.Observe(Activity{true, b.now})
		m.RecordChart()
		m.RecordAPI()
		if err := m.Flush(); err != nil {
			t.Fatal(err)
		}
		b.now = b.now.Add(normalCheck)
		m = b.open()
		if m.Check(ctx, false).Usage != (Usage{Today: 22, Total: 102}) {
			t.Fatal("重启后本机时长应接着累计")
		}
		want := []day{{date(b.now), 2, 1, 1}}
		if !reflect.DeepEqual(b.usage[len(b.usage)-1], want) {
			t.Fatal("只能上传换编号后的增量")
		}
	}
	b.files["device.dat"].data = []byte("broken")
	m := b.open()
	if m.Status().Usage != (Usage{Today: 22, Total: 102}) {
		t.Fatal("一天内多次恢复也应保留本机时长")
	}
	b.now = b.now.AddDate(0, 0, 1)
	if m.Status().Usage != (Usage{Total: 102}) {
		t.Fatal("跨日后今日时长应归零")
	}
}

func TestLegacyUsageBinding(t *testing.T) {
	for _, tc := range []struct {
		name, state, replacement string
		keep                     bool
	}{
		{"原编号有许可", "active", "", true},
		{"原编号无许可", "missing", "", true},
		{"许可属于另一台旧设备", "active", "dev-other", false},
		{"无许可且重建编号", "missing", "broken", false},
		{"有许可且重建编号", "active", "broken", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := fixture(t)
			b.state = tc.state
			b.files["device.dat"] = &memory{data: []byte("dev-" + rand.Text())}
			old := b.open()
			old.RecordChart()
			old.Check(t.Context(), false)
			old.saved.Device = ""
			data, err := json.Marshal(old.saved)
			if err != nil || old.store.Save(data) != nil {
				t.Fatal("无法构造旧版记录")
			}
			if tc.replacement != "" {
				b.files["device.dat"].data = []byte(tc.replacement)
			}
			b.open()
			b.now = b.now.Add(normalCheck)
			m := b.open()
			m.Check(t.Context(), true)
			var want []day
			if tc.keep {
				want = []day{{date(b.now), 0, 1, 0}}
			}
			if len(b.usage) != 2 || !reflect.DeepEqual(b.usage[1], want) {
				t.Fatal("旧版用量归属不正确")
			}
			if b.open().saved.Device != m.device.ID {
				t.Fatal("升级后应持久化用量所属的设备")
			}
		})
	}
}
