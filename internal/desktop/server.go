package desktop

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"strings"
)

const DefaultAddress = "127.0.0.1:43127"

//go:embed web/*
var webFiles embed.FS

type appConfig struct {
	WorkerURL string `json:"workerUrl"`
}

func Listen(address string) (net.Listener, error) {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return nil, fmt.Errorf("invalid listen address: %w", err)
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return nil, errors.New("local UI server must bind to a loopback IP address")
	}
	return net.Listen("tcp", address)
}

func NewHandler(workerURL, listenAddress string) (http.Handler, error) {
	workerOrigin, err := parseWorkerOrigin(workerURL)
	if err != nil {
		return nil, err
	}

	files, err := fs.Sub(webFiles, "web")
	if err != nil {
		return nil, fmt.Errorf("load embedded UI: %w", err)
	}
	static := http.FileServer(http.FS(files))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /config.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(appConfig{WorkerURL: workerURL})
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	})
	mux.Handle("/", static)

	expectedHost := listenAddress
	connectSource := "'self'"
	if workerOrigin != "" {
		connectSource += " " + workerOrigin
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != expectedHost {
			http.Error(w, "invalid host", http.StatusMisdirectedRequest)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Security-Policy", "default-src 'self'; connect-src "+connectSource+"; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		mux.ServeHTTP(w, r)
	}), nil
}

func parseWorkerOrigin(workerURL string) (string, error) {
	workerURL = strings.TrimSpace(workerURL)
	if workerURL == "" {
		return "", nil
	}
	parsed, err := url.Parse(workerURL)
	if err != nil || parsed.Host == "" || parsed.User != nil ||
		(parsed.Path != "" && parsed.Path != "/") || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", errors.New("APP_WORKER_URL must be an HTTP(S) URL without user info")
	}
	if parsed.Scheme == "https" {
		return parsed.Scheme + "://" + parsed.Host, nil
	}
	if parsed.Scheme == "http" && (parsed.Hostname() == "127.0.0.1" || parsed.Hostname() == "::1") {
		return parsed.Scheme + "://" + parsed.Host, nil
	}
	return "", errors.New("APP_WORKER_URL must use HTTPS except for a loopback URL during local development")
}
