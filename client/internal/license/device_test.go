package license

import (
	"crypto/rand"
	"errors"
	"testing"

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
	first.Check(t.Context(), false)
	file := b.deviceFile()
	file.failures, file.readOnly = 2, true
	m := b.open()
	if file.saves != 1 || !deviceFormat.MatchString(m.device.ID) || m.device.ID == first.device.ID {
		t.Fatal("无法保存时仍应有临时编号")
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
