package desktop

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestListenRejectsNonLoopbackAddress(t *testing.T) {
	for _, address := range []string{"0.0.0.0:43127", ":43127", "example.com:43127"} {
		if listener, err := Listen(address); err == nil {
			_ = listener.Close()
			t.Fatalf("Listen(%q) unexpectedly succeeded", address)
		}
	}
}

func TestHandlerServesConfigAndRestrictsHost(t *testing.T) {
	handler, err := NewHandler("https://example.workers.dev", DefaultAddress)
	if err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43127/config.json", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("config response status = %d, want %d", response.Code, http.StatusOK)
	}
	if got := response.Header().Get("Content-Security-Policy"); got == "" {
		t.Fatal("expected content security policy")
	}

	request = httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43127/config.json", nil)
	request.Host = "attacker.example"
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusMisdirectedRequest {
		t.Fatalf("invalid host status = %d, want %d", response.Code, http.StatusMisdirectedRequest)
	}
}

func TestHandlerRejectsNonHTTPSWorkerURL(t *testing.T) {
	if _, err := NewHandler("http://example.workers.dev", DefaultAddress); err == nil {
		t.Fatal("expected non-HTTPS worker URL to be rejected")
	}
	if _, err := NewHandler("https://example.workers.dev/?x=1", DefaultAddress); err == nil {
		t.Fatal("expected worker URL with a query to be rejected")
	}
	if _, err := NewHandler("http://127.0.0.1:8787", DefaultAddress); err != nil {
		t.Fatalf("loopback HTTP URL should be allowed for local development: %v", err)
	}
}
