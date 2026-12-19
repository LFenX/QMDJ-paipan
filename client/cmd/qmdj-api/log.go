package main

import (
	"errors"
	"os"
)

const logLimit = 10 << 20

type rotatingLog struct {
	path string
	file *os.File
	size int64
}

func (l *rotatingLog) open() error {
	f, err := os.OpenFile(l.path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		f.Close()
		return errors.New("日志路径必须是普通文件")
	}
	l.file, l.size = f, st.Size()
	return nil
}

func (l *rotatingLog) Close() error {
	if l.file == nil {
		return nil
	}
	f := l.file
	l.file = nil
	return f.Close()
}

// log.Logger 会串行写入整行，轮转不能把同一条请求拆开。
func (l *rotatingLog) Write(p []byte) (int, error) {
	if l.file == nil {
		if err := l.open(); err != nil {
			return 0, err
		}
	}
	if l.size+int64(len(p)) > logLimit {
		if err := l.Close(); err != nil {
			return 0, err
		}
		if err := os.Rename(l.path+".1", l.path+".2"); err != nil && !os.IsNotExist(err) {
			return 0, err
		}
		if err := os.Rename(l.path, l.path+".1"); err != nil {
			return 0, err
		}
		if err := l.open(); err != nil {
			return 0, err
		}
	}
	n, err := l.file.Write(p)
	l.size += int64(n)
	return n, err
}
