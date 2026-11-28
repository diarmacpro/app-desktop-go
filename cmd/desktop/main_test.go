package main

import "testing"

func TestResolveWorkerURLPrefersEmbeddedURL(t *testing.T) {
	got := resolveWorkerURL("https://embedded.example.workers.dev", "https://environment.example.workers.dev")
	want := "https://embedded.example.workers.dev"
	if got != want {
		t.Fatalf("resolveWorkerURL() = %q, want %q", got, want)
	}
}

func TestResolveWorkerURLUsesEnvironmentForUnconfiguredBuild(t *testing.T) {
	got := resolveWorkerURL("", " https://environment.example.workers.dev ")
	want := "https://environment.example.workers.dev"
	if got != want {
		t.Fatalf("resolveWorkerURL() = %q, want %q", got, want)
	}
}
