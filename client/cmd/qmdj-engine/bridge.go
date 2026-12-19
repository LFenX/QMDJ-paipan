//go:build qmdj_mobile

package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"sync"
	"time"
)

type message struct {
	ID         int64  `json:"id"`
	Foreground bool   `json:"foreground,omitempty"`
	IdleMS     *int64 `json:"idle_ms,omitempty"`
	Op         string `json:"op,omitempty"`
	Value      string `json:"value,omitempty"`
	Data       []byte `json:"data,omitempty"`
	Failed     bool   `json:"failed,omitempty"`
}

type bridge struct {
	mu         sync.Mutex
	out        *json.Encoder
	next       int64
	waiting    map[int64]chan message
	done       chan struct{}
	visibility chan struct{}
}

var errHost = errors.New("无法连接安卓外壳")

func connect(input io.Reader, output io.Writer, networkChanged func()) *bridge {
	b := &bridge{out: json.NewEncoder(output), waiting: make(map[int64]chan message), done: make(chan struct{}), visibility: make(chan struct{}, 1)}
	go func() {
		defer close(b.done)
		decoder := json.NewDecoder(input)
		for {
			var m message
			if decoder.Decode(&m) != nil {
				return
			}
			if m.Op == "visibility" {
				// 不能在读取管道的协程里等待 Keystore 的回包。
				select {
				case b.visibility <- struct{}{}:
				default:
				}
				continue
			}
			if m.Op == "network" {
				networkChanged()
				continue
			}
			b.mu.Lock()
			reply := b.waiting[m.ID]
			delete(b.waiting, m.ID)
			b.mu.Unlock()
			if reply != nil {
				reply <- m
			}
		}
	}()
	return b
}

// 系统 DNS 请求可能慢于本机读写，需要按编号配对，不能让迟到的答复落到下一个请求。
func (b *bridge) call(ctx context.Context, m message) (message, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	ch := make(chan message, 1)
	b.mu.Lock()
	b.next++
	m.ID = b.next
	b.waiting[m.ID] = ch
	err := b.out.Encode(m)
	b.mu.Unlock()
	defer func() { b.mu.Lock(); delete(b.waiting, m.ID); b.mu.Unlock() }()
	if err != nil {
		return message{}, errHost
	}
	select {
	case reply := <-ch:
		if !reply.Failed {
			return reply, nil
		}
	case <-ctx.Done():
		return message{}, ctx.Err()
	case <-b.done:
	}
	return message{}, errHost
}

// 密钥只在 Android Keystore 内使用，Go 不持有密钥和明文凭据文件。
type protectedFile struct {
	host *bridge
	name string
}

func (s protectedFile) Load() ([]byte, error) {
	r, err := s.host.call(context.Background(), message{Op: "load", Value: s.name})
	return r.Data, err
}
func (s protectedFile) Save(data []byte) error {
	if len(data) == 0 || len(data) > 65536 {
		return errors.New("账号状态长度无效")
	}
	_, err := s.host.call(context.Background(), message{Op: "save", Value: s.name, Data: data})
	return err
}
func (s protectedFile) Clear() error {
	_, err := s.host.call(context.Background(), message{Op: "clear", Value: s.name})
	return err
}
