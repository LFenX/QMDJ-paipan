// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package update

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const maxInstaller = 256 << 20

var (
	errDownload = errors.New("安装包下载中断，请检查网络后重试。")
	errMissing  = errors.New("该版本缺少安装包，请稍后重试。")
	errStalled  = errors.New("下载长时间没有进展，请检查网络后重试。")
	errHash     = errors.New("安装包校验失败，已停止更新。请重新下载。")
	errWrite    = errors.New("无法保存安装包，请检查磁盘空间和写入权限。")
)

type report func(done, size int64)

func (s source) download(ctx context.Context, dir, version, want string, progress report) (string, error) {
	if os.MkdirAll(dir, 0700) != nil {
		return "", errWrite
	}
	var err error
	var mismatch bool
	urls := []string{s.pkg.relay + version, downloadURL(version) + s.pkg.name(version)}
	for _, url := range urls {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		var file string
		file, err = s.transfer(ctx, url, dir, version, want, progress)
		// 直连前必须删除不合格的临时文件，两次下载都要符合原先取得的校验值。
		if err == nil || errors.Is(err, errWrite) {
			return file, err
		}
		mismatch = mismatch || errors.Is(err, errHash)
	}
	// 转发来的包校验失败后，如果又无法直连，仍应明确提示校验失败。
	if mismatch && ctx.Err() == nil {
		return "", errHash
	}
	return "", err
}

func (s source) transfer(ctx context.Context, url, dir, version, want string, progress report) (string, error) {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	// 首批数据迟迟不到时尽快换源，开始传输后仍按连续无进展时间判断。
	timer := time.AfterFunc(min(s.stall, 5*time.Second), func() { cancel(errStalled) })
	defer timer.Stop()
	interrupted := func() error {
		if cause := context.Cause(ctx); cause != nil {
			return cause
		}
		return errDownload
	}
	resp, err := get(ctx, &s.client, url)
	if err != nil {
		return "", interrupted()
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return "", errMissing
	}
	if resp.StatusCode != http.StatusOK || resp.ContentLength > maxInstaller {
		return "", errDownload
	}
	f, err := os.CreateTemp(dir, s.pkg.prefix+version+"-*.part")
	if err != nil {
		return "", errWrite
	}
	defer os.Remove(f.Name())
	defer f.Close()
	h := sha256.New()
	var done int64
	size := max(resp.ContentLength, 0)
	progress(0, size)
	buf := make([]byte, 64<<10)
	for {
		n, err := resp.Body.Read(buf)
		if n > 0 {
			timer.Reset(s.stall)
			done += int64(n)
			if done > maxInstaller {
				return "", errDownload
			}
			if _, writeErr := f.Write(buf[:n]); writeErr != nil {
				return "", errWrite
			}
			h.Write(buf[:n])
			progress(done, size)
		}
		if ctx.Err() != nil {
			return "", interrupted()
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", interrupted()
		}
	}
	if done == 0 || size > 0 && done != size {
		return "", errDownload
	}
	if hex.EncodeToString(h.Sum(nil)) != want {
		return "", errHash
	}
	if f.Close() != nil {
		return "", errWrite
	}
	// 取消后立刻重试时，旧请求的清理不能删掉新请求的文件。
	path := strings.TrimSuffix(f.Name(), ".part") + s.pkg.suffix
	if os.Rename(f.Name(), path) != nil {
		return "", errWrite
	}
	return path, nil
}

func prune(ctx context.Context, dir, current string) {
	windowsPackage.prune(ctx, dir, current)
}

func (p packageSpec) prune(ctx context.Context, dir, current string) {
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		match := p.cache.FindStringSubmatch(entry.Name())
		if !entry.Type().IsRegular() || match == nil || (strings.HasSuffix(entry.Name(), p.suffix) && newer(match[1], current)) {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		// 新版进程可能先于安装程序退出时启动，Windows 暂时不允许删除正在运行的文件。
		for range 30 {
			if err := os.Remove(path); err == nil || os.IsNotExist(err) {
				break
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(200 * time.Millisecond):
			}
		}
	}
}

type installer struct {
	version, path, sum string
	size               int64
}

func (p packageSpec) candidates(dir, version string) []string {
	entries, _ := os.ReadDir(dir)
	var paths []string
	for _, entry := range entries {
		if entry.Type().IsRegular() && strings.HasSuffix(entry.Name(), p.suffix) && strings.HasPrefix(entry.Name(), p.prefix+version+"-") && p.cache.MatchString(entry.Name()) {
			paths = append(paths, filepath.Join(dir, entry.Name()))
		}
	}
	return paths
}

func reuse(ctx context.Context, paths []string, version, sum string) installer {
	for _, path := range paths {
		if ctx.Err() != nil {
			break
		}
		info, err := os.Lstat(path)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if verified(path, sum, func() error { return nil }) == nil {
			return installer{version, path, sum, info.Size()}
		}
	}
	return installer{}
}

func verified(path, want string, start func() error) error {
	file, err := openInstaller(path)
	if err != nil {
		return errHash
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > maxInstaller {
		return errHash
	}
	sha := sha256.New()
	if _, err = io.Copy(sha, file); err != nil || hex.EncodeToString(sha.Sum(nil)) != want {
		return errHash
	}
	return start()
}
