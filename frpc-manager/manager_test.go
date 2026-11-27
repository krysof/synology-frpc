package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDSMGroupDecision(t *testing.T) {
	no := errors.New("unavailable")
	for _, tc := range []struct {
		name, ids string
		ae, ge    error
		want      int
	}{
		{"", "", nil, nil, 401}, {"admin", "101", no, nil, 401}, {"admin", "101", nil, no, 403}, {"ordinary", "100 1101", nil, nil, 403}, {"someone\nelse", "101", nil, nil, 403}, {"-user", "101", nil, nil, 403}, {"actual-admin\n", "100 101", nil, nil, 200}} {
		got := authorize(func() ([]byte, error) { return []byte(tc.name), tc.ae }, func(string) (string, []byte, error) { return "101", []byte(tc.ids), tc.ge })
		if got != tc.want {
			t.Fatalf("%q: %d != %d", tc.name, got, tc.want)
		}
	}
}

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestGatewayBoundary(t *testing.T) {
	for _, tc := range []struct {
		role                          int
		method, route, header, origin string
		want                          int
	}{
		{401, "GET", "/", "", "", 401}, {403, "GET", "/api/config", "", "", 403}, {403, "POST", "/api/service/start", "1", "", 403},
		{200, "POST", "/api/config", "", "", 403}, {200, "POST", "/api/config", "1", "https://other.invalid", 403}, {200, "GET", "/unknown", "", "", 404}, {200, "POST", "/api/config", "1", "https://nas.test:5001", 200}, {200, "GET", "/app.js", "", "", 200},
	} {
		hits := 0
		client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
			hits++
			if r.Header.Get("Cookie") != "" || r.Header.Get("X-Remote-User") != "" {
				t.Fatal("forwarded credentials")
			}
			return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("ok"))}, nil
		})}
		r := httptest.NewRequest(tc.method, "https://nas.test:5001/manager.cgi?route="+tc.route, nil)
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("X-Frpc-UI", tc.header)
		r.Header.Set("X-Remote-User", "admin")
		r.Header.Set("Cookie", "id=dummy")
		w := httptest.NewRecorder()
		gateway(func(context.Context) int { return tc.role }, client)(w, r)
		if w.Code != tc.want || (hits > 0) != (tc.want == 200) {
			t.Errorf("%+v got %d hits %d", tc, w.Code, hits)
		}
	}
}
func TestSaveVerificationConflictBackupAndRollback(t *testing.T) {
	path := filepath.Join(t.TempDir(), "frpc.toml")
	orig := "# custom\nserverAddr = \"old\"\n"
	_ = os.WriteFile(path, []byte(orig), 0600)
	c := NewConfigManager(path, "missing")
	c.verify = func(p string) error {
		b, _ := os.ReadFile(p)
		if string(b) == "invalid" {
			return errors.New("invalid")
		}
		return nil
	}
	l := NewLogger(10)
	h := NewHandler(NewProcessManager("nonexistent-test-bin", path, l), c, l)
	post := func(text, rev string, on *bool) int {
		t.Helper()
		b, _ := json.Marshal(map[string]any{"config": text, "revision": rev, "apply": on})
		w := httptest.NewRecorder()
		h.HandleConfig(w, httptest.NewRequest("POST", "/api/config", bytes.NewReader(b)))
		return w.Code
	}
	if post("invalid", revision(orig), nil) != 400 || post("new", "stale", nil) != 409 {
		t.Fatal("validation/conflict")
	}
	if b, _ := c.Read(); b != orig {
		t.Fatal("old configuration changed")
	}
	if post("new", revision(orig), nil) != 200 {
		t.Fatal("save")
	}
	if b, _ := os.ReadFile(path + ".bak"); string(b) != orig {
		t.Fatal("backup")
	}
	on := true
	if post("fails to start", revision("new"), &on) != 400 {
		t.Fatal("expected rollback")
	}
	if b, _ := c.Read(); b != "new" {
		t.Fatal("rollback lost bytes")
	}
	if err := h.setDesired(false); err != nil || h.desired() {
		t.Fatal("stop marker")
	}
}
