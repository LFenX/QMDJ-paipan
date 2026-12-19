//go:build setuppayload

// Copyright (c) 2026 LFen (https://lfen.ink) — lg-monitor

package main

import _ "embed"

//go:embed payload/engine.exe
var engine []byte

//go:embed payload/icon.png
var icon []byte
