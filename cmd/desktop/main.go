package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/diarmacpro/app-desktop-go/internal/desktop"
)

var workerURL string

func resolveWorkerURL(embeddedURL, environmentURL string) string {
	if configuredURL := strings.TrimSpace(embeddedURL); configuredURL != "" {
		return configuredURL
	}
	return strings.TrimSpace(environmentURL)
}

func main() {
	addr := flag.String("addr", desktop.DefaultAddress, "loopback address for the local UI server")
	noBrowser := flag.Bool("no-browser", false, "do not open the local UI in the system browser")
	flag.Parse()

	workerURL = resolveWorkerURL(workerURL, os.Getenv("APP_WORKER_URL"))

	listener, err := desktop.Listen(*addr)
	if err != nil {
		log.Fatalf("start local UI server: %v", err)
	}

	handler, err := desktop.NewHandler(workerURL, listener.Addr().String())
	if err != nil {
		_ = listener.Close()
		log.Fatalf("configure local UI server: %v", err)
	}

	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	serverErrors := make(chan error, 1)
	go func() {
		serverErrors <- server.Serve(listener)
	}()

	localURL := "http://" + listener.Addr().String() + "/"
	log.Printf("Local UI available at %s", localURL)
	if !*noBrowser {
		if err := desktop.OpenBrowser(localURL); err != nil {
			log.Printf("Could not open the system browser: %v. Open %s manually.", err, localURL)
		}
	}

	signalContext, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	select {
	case <-signalContext.Done():
	case err := <-serverErrors:
		if err != nil && err != http.ErrServerClosed {
			log.Fatalf("local UI server stopped unexpectedly: %v", err)
		}
		return
	}

	shutdownContext, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownContext); err != nil {
		log.Printf("Graceful shutdown failed: %v", err)
		_ = server.Close()
	}
}
