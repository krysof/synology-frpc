package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"os/user"
	"strings"
	"time"
)

const privateDir = "/var/packages/frpc/etc/.manager"
const managerSocket = privateDir + "/manager.sock"

const maxConfig = 1 << 20

// DSM supplies the CGI environment. Never accept a username/group from an HTTP header.
func dsmAdmin(ctx context.Context) int {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	return authorize(func() ([]byte, error) {
		return exec.CommandContext(ctx, "/usr/syno/synoman/webman/modules/authenticate.cgi").Output()
	}, func(name string) (string, []byte, error) {
		group, err := user.LookupGroup("administrators")
		if err != nil {
			return "", nil, err
		}
		for _, bin := range []string{"/usr/bin/id", "/bin/id"} {
			ids, e := exec.CommandContext(ctx, bin, "-G", name).Output()
			if e == nil {
				return group.Gid, ids, nil
			}
		}
		return "", nil, fmt.Errorf("DSM group lookup failed")
	})
}
func authorize(auth func() ([]byte, error), groups func(string) (string, []byte, error)) int {
	b, e := auth()
	if e != nil || len(b) == 0 {
		return 401
	}
	name := strings.TrimRight(string(b), "\r\n")
	if name == "" || len(name) > 256 || strings.ContainsAny(name, "\r\n\x00") || name[0] == '-' {
		return 403
	}
	target, ids, e := groups(name)
	if e != nil || target == "" {
		return 403
	}
	for _, id := range strings.Fields(string(ids)) {
		if id == target {
			return 200
		}
	}
	return 403
}

func unixClient(path string) *http.Client {
	return &http.Client{Timeout: 40 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }, Transport: &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", path)
	}}}
}

func gateway(check func(context.Context) int, client *http.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'self'; object-src 'none'; base-uri 'none'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if s := check(r.Context()); s != 200 {
			jsonError(w, s, "DSM administrator session required")
			return
		}
		route := r.URL.Query().Get("route")
		if route == "" {
			route = "/"
		}
		switch route {
		case "/", "/app.js", "/style.css", "/i18n.js", "/api/config", "/api/service/status", "/api/service/restart", "/api/service/start", "/api/service/stop", "/api/proxy/status", "/api/logs":
		default:
			http.NotFound(w, r)
			return
		}
		if r.Method != "GET" && r.Method != "POST" {
			jsonError(w, 405, "method not allowed")
			return
		}
		if r.Method == "POST" {
			// A cross-origin form cannot set this header; never grant CORS.
			if r.Header.Get("X-Frpc-UI") != "1" || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
				jsonError(w, 403, "same-origin UI request required")
				return
			}
			if origin := r.Header.Get("Origin"); origin != "" {
				u, e := url.Parse(origin)
				if e != nil || (u.Scheme != "http" && u.Scheme != "https") || !strings.EqualFold(u.Host, r.Host) {
					jsonError(w, 403, "invalid origin")
					return
				}
			}
		}
		target := "http://frpc" + route
		if route == "/api/logs" {
			target += "?n=" + url.QueryEscape(r.URL.Query().Get("n"))
		}
		var body io.Reader
		if r.Method == "POST" {
			b, e := io.ReadAll(http.MaxBytesReader(w, r.Body, maxConfig*6+1024))
			if e != nil {
				jsonError(w, 413, "request too large")
				return
			}
			body = strings.NewReader(string(b))
		}
		req, err := http.NewRequestWithContext(r.Context(), r.Method, target, body)
		if err != nil {
			jsonError(w, 400, "bad request")
			return
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			jsonError(w, 503, "FRPC manager unavailable")
			return
		}
		defer resp.Body.Close()
		w.Header().Set("Content-Type", resp.Header.Get("Content-Type"))
		w.WriteHeader(resp.StatusCode)
		io.Copy(w, resp.Body)
	}
}

func coreStatus(coreSocket string) ([]byte, error) {
	resp, err := unixClient(coreSocket).Get("http://frpc/api/status")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("status: %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 4<<20))
}
