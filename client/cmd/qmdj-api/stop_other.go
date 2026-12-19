//go:build !windows

package main

import "errors"

func requestStop(string) error                 { return errors.New("请向服务进程发送停止信号") }
func watchStop(string, func()) (func(), error) { return func() {}, nil }
