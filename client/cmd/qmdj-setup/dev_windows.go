//go:build !setuppayload

package main

import "fmt"

func main() {
	fmt.Println("未嵌入安装包，请使用 client/scripts/build-installer.ps1 构建。")
}
