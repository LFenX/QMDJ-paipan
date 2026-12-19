package localconfig

import (
	"encoding/json"
	"io"
	"os"
)

// 窗口位置和服务开关只需几百字节，文件损坏时不能让启动过程耗尽内存。
func Read(path string, dst any) bool {
	const limit = 4096
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	return err == nil && len(data) <= limit && json.Unmarshal(data, dst) == nil
}
