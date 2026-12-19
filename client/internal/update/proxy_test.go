package update

import (
	"net/http"
	"net/url"
	"testing"
)

func TestProxySelection(t *testing.T) {
	t.Setenv("HTTPS_PROXY", "")
	t.Setenv("https_proxy", "")
	var system string
	var env *url.URL
	reads := 0
	selectProxy := proxySelector(func(*http.Request) (*url.URL, error) { return env, nil }, func() string { reads++; return system })
	assert := func(uri, expected string) {
		t.Helper()
		req, err := http.NewRequest(http.MethodGet, uri, nil)
		if err != nil {
			t.Fatal(err)
		}
		got, err := selectProxy(req)
		if err != nil {
			t.Fatal(err)
		}
		var address string
		if got != nil {
			address = got.String()
		}
		if address != expected {
			t.Errorf("%s: got %q want %q", uri, address, expected)
		}
	}
	assert(releases, "")
	system = "127.0.0.1:8081"
	assert(releases, "http://127.0.0.1:8081")
	system = "http=proxy.example.com:3128; HTTPS=127.0.0.1:8082"
	assert(releases, "http://127.0.0.1:8082")
	system = ""
	assert(releases, "")
	if reads != 4 {
		t.Fatal("settings did not refresh")
	}
	system = "proxy.example.com:8888"
	env, _ = url.Parse("http://proxy.example.com:8889")
	assert(releases, env.String())
	for _, host := range []string{"localhost", "localhost.", "127.0.0.1", "127.0.0.2", "[::1]", "desktop"} {
		assert("https://"+host+"/", "")
	}
	if reads != 4 {
		t.Fatal("environment or local bypass ignored")
	}
	env = nil
	t.Setenv("HTTPS_PROXY", "http://proxy.example.com:3128")
	assert(releases, "")
}

func TestMalformedProxy(t *testing.T) {
	for _, value := range []string{"http=localhost:8080", "https=", "bad address", "file://example.com/test", "https://", "http://example.com/path"} {
		if parseProxy(value, "https") != nil {
			t.Errorf("accepted %q", value)
		}
	}
}
