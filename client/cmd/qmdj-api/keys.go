package main

import (
	"context"
	"crypto/sha256"
	"net/netip"
	"strings"
	"sync"
	"time"
)

const (
	maxKeys     = 4096
	maxSources  = 8192
	maxRunning  = 8
	perKey      = 2
	limit       = 60
	maxInvalid  = 20
	reportTick  = time.Second
	reportGap   = 10 * time.Second
	reportRetry = 15 * time.Second
)

type window struct {
	used  int
	reset time.Time
}

func (q window) current(now time.Time) window {
	if !now.Before(q.reset) {
		return window{reset: now.Add(time.Minute)}
	}
	return q
}

type entry struct {
	id, code     string
	until, grace time.Time
	checking     chan struct{}
	quota        window
	running      int

	// 仅待补报时在内存中保留调用凭据，核对成功后马上释放。
	credential string
	pending    int
	reportAt   time.Time
}

type keyring struct {
	mu       sync.Mutex
	keys     map[[sha256.Size]byte]*entry
	failures map[netip.Addr]window
	running  int
	check    checkFunc
	now      func() time.Time
}

func newKeyring(check checkFunc) *keyring {
	return &keyring{keys: make(map[[sha256.Size]byte]*entry), failures: make(map[netip.Addr]window), check: check, now: time.Now}
}

// 已在计算、正在核对、有待报次数或当分钟额度尚未重置的记录不能被挤掉。
func (k *keyring) lookup(hash [sha256.Size]byte, now time.Time) *entry {
	if e := k.keys[hash]; e != nil {
		return e
	}
	if len(k.keys) >= maxKeys {
		var oldest *entry
		var victim [sha256.Size]byte
		for h, e := range k.keys {
			if e.checking != nil || e.running != 0 || e.pending != 0 || now.Before(e.quota.reset) {
				continue
			}
			if oldest == nil || e.until.Before(oldest.until) {
				oldest, victim = e, h
			}
			if !now.Before(e.until) {
				break
			}
		}
		if oldest == nil {
			return nil
		}
		delete(k.keys, victim)
	}
	e := new(entry)
	k.keys[hash] = e
	return e
}

type verification struct {
	e     *entry
	key   string
	calls int
}

// 请求和定时补报共用同一把核对锁，网络请求不阻塞其他密钥。
func (e *entry) start(key string, now time.Time, force bool) verification {
	e.checking = make(chan struct{})
	// 宽限期可能先于补报间隔到期，此时只核对权限，不提前重发上一批。
	calls := 0
	if e.pending > 0 && (force || !now.Before(e.reportAt)) {
		calls = min(e.pending, 100000)
		e.reportAt = now.Add(reportGap)
	}
	return verification{e, key, calls}
}

func (k *keyring) verify(ctx context.Context, v verification) {
	id, code := k.check(ctx, v.key, v.calls)
	k.mu.Lock()
	defer k.mu.Unlock()
	now := k.now()
	e := v.e
	close(e.checking)
	e.checking = nil
	switch code {
	case "":
		e.id, e.code = id, ""
		e.until = now.Add(5 * time.Minute)
		e.grace = now.Add(time.Hour)
		e.pending -= v.calls
		if e.pending == 0 {
			e.credential = ""
		}
	case invalid, inactive:
		e.id, e.code = "", code
		e.grace = time.Time{}
		e.until = now.Add(30 * time.Second)
		e.pending, e.credential = 0, ""
		e.reportAt = time.Time{}
	default:
		if ctx.Err() != nil {
			if v.calls > 0 {
				e.reportAt = now.Add(reportRetry)
			}
			return
		}
		e.until = now.Add(reportRetry)
		e.reportAt = e.until
		// 连续断网不能滚动延长上次明确许可的一小时上限。
		if now.Before(e.grace) {
			if e.until.After(e.grace) {
				e.until = e.grace
			}
			e.code = ""
		} else {
			e.code = unavailable
		}
	}
}

func (k *keyring) release(e *entry, key string, success bool) {
	k.mu.Lock()
	defer k.mu.Unlock()
	e.running--
	k.running--
	if success && e.code != invalid && e.code != inactive {
		if e.pending == 0 {
			e.credential = strings.Clone(key)
		}
		e.pending++
	}
}

// 慢连接只占一个名额，不拖延下一轮其他密钥的上报。
type reports struct {
	slots chan struct{}
	wg    sync.WaitGroup
}

func (k *keyring) reportLoop(ctx context.Context) {
	tick := time.NewTicker(reportTick)
	defer tick.Stop()
	pool := reports{slots: make(chan struct{}, 8)}
	defer pool.wg.Wait()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			k.schedule(ctx, false, &pool)
		}
	}
}

func (k *keyring) report(ctx context.Context, force bool) {
	pool := reports{slots: make(chan struct{}, 8)}
	k.schedule(ctx, force, &pool)
	pool.wg.Wait()
}

func (k *keyring) schedule(ctx context.Context, force bool, pool *reports) {
	k.mu.Lock()
	now := k.now()
	var work []*entry
	for h, e := range k.keys {
		if e.checking != nil {
			continue
		}
		if e.pending != 0 {
			if force || !now.Before(e.reportAt) {
				work = append(work, e)
			}
		} else if e.running == 0 && !now.Before(e.until) && !now.Before(e.grace) && !now.Before(e.quota.reset) {
			delete(k.keys, h)
		}
	}
	for ip, q := range k.failures {
		if !now.Before(q.reset) {
			delete(k.failures, ip)
		}
	}
	k.mu.Unlock()

	checkCtx := ctx
	if !force {
		// 停止扫描后先等在途回包，避免退出补报重复发送已入账的次数。
		checkCtx = context.WithoutCancel(ctx)
	}
	for _, e := range work {
		select {
		case <-ctx.Done():
			return
		case pool.slots <- struct{}{}:
		}
		k.mu.Lock()
		if e.checking != nil || e.pending == 0 || (!force && k.now().Before(e.reportAt)) {
			k.mu.Unlock()
			<-pool.slots
			continue
		}
		check := e.start(e.credential, k.now(), force)
		k.mu.Unlock()
		pool.wg.Go(func() {
			defer func() { <-pool.slots }()
			k.verify(checkCtx, check)
		})
	}
}
