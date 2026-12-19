package account

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

func NewWithAvatars(address string, store Store, dir string) *Client {
	c := New(address, store)
	c.avatarDir = dir
	return c
}

func (c *Client) avatarPath() string {
	if !c.SignedIn() || c.avatarDir == "" {
		return ""
	}
	// 文件名不暴露邮箱，本机联调与正式服务的同名账号也不共用头像。
	owner := sha256.Sum256([]byte(c.base + "\x00" + strings.ToLower(strings.TrimSpace(c.current.Email))))
	return filepath.Join(c.avatarDir, fmt.Sprintf("%x.avatar", owner))
}

func (c *Client) loadAvatar() string {
	path := c.avatarPath()
	if path == "" {
		return ""
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, MaxAvatar+sha256.Size+1))
	if err != nil || len(data) <= sha256.Size || len(data) > MaxAvatar+sha256.Size {
		return ""
	}
	// 仅校验图片文件头无法发现写到一半的内容或损坏后仍能解码的图片。
	value := data[sha256.Size:]
	sum := sha256.Sum256(value)
	if !bytes.Equal(data[:sha256.Size], sum[:]) || CheckAvatar(string(value)) != nil {
		return ""
	}
	return string(value)
}

func saveAvatar(path, value string) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".avatar-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	sum := sha256.Sum256([]byte(value))
	_, err = f.Write(append(sum[:], value...))
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (c *Client) SetAvatar(value string) (State, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.SignedIn() {
		return State{}, signInRequired()
	}
	if err := CheckAvatar(value); err != nil {
		return State{}, &Error{Status: 400, Code: "invalid_avatar", Message: err.Error()}
	}
	path := c.avatarPath()
	if path == "" || saveAvatar(path, value) != nil {
		return State{}, &Error{Status: 500, Code: "storage_error", Message: "无法保存头像，请检查磁盘空间和写入权限。"}
	}
	return c.state(), nil
}
