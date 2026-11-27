package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

type Handler struct {
	generation uint64
	proc       *ProcessManager
	cfg        *ConfigManager
	logger     *Logger
	change     sync.Mutex
}

func NewHandler(p *ProcessManager, c *ConfigManager, l *Logger) *Handler {
	return &Handler{proc: p, cfg: c, logger: l}
}
func jsonResponse(w http.ResponseWriter, code int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(data)
}
func jsonOK(w http.ResponseWriter, data any) { jsonResponse(w, 200, data) }
func jsonError(w http.ResponseWriter, code int, msg string) {
	jsonResponse(w, code, map[string]string{"error": msg})
}
func (h *Handler) marker() string { return filepath.Join(filepath.Dir(h.cfg.path), "stopped") }
func (h *Handler) desired() bool  { _, e := os.Stat(h.marker()); return os.IsNotExist(e) }
func (h *Handler) setDesired(on bool) error {
	if !on {
		return atomicWrite(h.marker(), "stopped\n")
	}
	e := os.Remove(h.marker())
	if os.IsNotExist(e) {
		return nil
	}
	return e
}
func (h *Handler) apply(on bool) error {
	if on {
		if e := h.proc.Restart(); e != nil {
			return e
		}
	} else if e := h.proc.Stop(); e != nil {
		return e
	}
	return h.setDesired(on)
}
func (h *Handler) HandleConfig(w http.ResponseWriter, r *http.Request) {
	h.change.Lock()
	defer h.change.Unlock()
	old, e := h.cfg.Read()
	if e != nil {
		jsonError(w, 500, "cannot read config")
		return
	}
	if r.Method == "GET" {
		jsonOK(w, map[string]string{"config": old, "revision": revision(old)})
		return
	}
	if r.Method != "POST" {
		jsonError(w, 405, "method not allowed")
		return
	}
	var req struct {
		Config   *string
		Revision string
		Apply    *bool
	}
	if e = json.NewDecoder(http.MaxBytesReader(w, r.Body, maxConfig*6+1024)).Decode(&req); e != nil || req.Config == nil {
		jsonError(w, 400, "invalid request")
		return
	}
	if req.Revision != revision(old) {
		jsonError(w, 409, "config changed; export your edits and reload")
		return
	}
	if e = h.cfg.Write(*req.Config, old); e != nil {
		jsonError(w, 400, e.Error())
		return
	}
	h.generation++
	if req.Apply != nil {
		running, desired := h.proc.IsRunning(), h.desired()
		if e = h.apply(*req.Apply); e != nil {
			stopErr := h.proc.Stop()
			restoreErr := atomicWrite(h.cfg.path, old)
			var startErr error
			if running && restoreErr == nil && stopErr == nil {
				startErr = h.proc.Restart()
			}
			if re := errors.Join(stopErr, restoreErr, startErr, h.setDesired(desired)); re != nil {
				jsonError(w, 500, fmt.Sprintf("apply failed: %v; recovery failed: %v", e, re))
				return
			}
			jsonError(w, 400, "apply failed; previous configuration restored: "+e.Error())
			return
		}
	}
	jsonOK(w, map[string]string{"revision": revision(*req.Config)})
}
func (h *Handler) service(w http.ResponseWriter, r *http.Request, on bool) {
	if r.Method != "POST" {
		jsonError(w, 405, "method not allowed")
		return
	}
	h.change.Lock()
	defer h.change.Unlock()
	h.generation++
	if r.URL.Path == "/api/service/start" && h.proc.IsRunning() {
		if err := h.setDesired(true); err != nil {
			jsonError(w, 500, err.Error())
			return
		}
		jsonOK(w, map[string]bool{"enabled": true})
		return
	}
	if e := h.apply(on); e != nil {
		jsonError(w, 500, e.Error())
		return
	}
	jsonOK(w, map[string]bool{"enabled": on})
}
func (h *Handler) HandleStart(w http.ResponseWriter, r *http.Request)   { h.service(w, r, true) }
func (h *Handler) HandleRestart(w http.ResponseWriter, r *http.Request) { h.service(w, r, true) }
func (h *Handler) HandleStop(w http.ResponseWriter, r *http.Request)    { h.service(w, r, false) }
func (h *Handler) HandleStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		jsonError(w, 405, "method not allowed")
		return
	}
	pid, up := h.proc.snapshot()
	jsonOK(w, map[string]any{"running": pid != 0, "enabled": h.desired(), "pid": pid, "uptime_seconds": int(up / time.Second)})
}
func (h *Handler) HandleProxyStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		jsonError(w, 405, "method not allowed")
		return
	}
	if !h.proc.IsRunning() {
		jsonOK(w, map[string]any{})
		return
	}
	b, e := coreStatus(h.proc.socket())
	if e != nil || !json.Valid(b) {
		jsonError(w, 502, "proxy status unavailable")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(b)
}
func (h *Handler) HandleLogs(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		jsonError(w, 405, "method not allowed")
		return
	}
	n, _ := strconv.Atoi(r.URL.Query().Get("n"))
	if n < 1 || n > 1000 {
		n = 200
	}
	jsonOK(w, map[string]any{"logs": h.logger.GetRecent(n)})
}
