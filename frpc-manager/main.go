package main

import (
	"context"
	"embed"
	"flag"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/cgi"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
)

//go:embed web
var webFS embed.FS

func main() {
	cgiMode := flag.Bool("cgi", false, "serve one DSM CGI request")
	bin := flag.String("frpc", "/var/packages/frpc/target/bin/frpc", "frpc executable")
	cfgPath := flag.String("config", "/var/packages/frpc/etc/frpc.toml", "config path")
	flag.Parse()
	if *cgiMode {
		if err := cgi.Serve(gateway(dsmAdmin, unixClient(managerSocket))); err != nil {
			log.Print(err)
		}
		return
	}
	privateDir := filepath.Join(filepath.Dir(*cfgPath), ".manager")
	managerSocket := filepath.Join(privateDir, "manager.sock")
	if err := os.MkdirAll(privateDir, 0700); err != nil {
		log.Fatal(err)
	}
	if err := os.Chmod(privateDir, 0700); err != nil {
		log.Fatal(err)
	}
	// Only unlink a stale socket in our private directory. The package script serializes starts.
	if c, e := net.DialTimeout("unix", managerSocket, time.Second); e == nil {
		c.Close()
		log.Fatal("manager already running")
	}
	if info, e := os.Lstat(managerSocket); e == nil && info.Mode()&os.ModeSocket != 0 {
		if e = os.Remove(managerSocket); e != nil {
			log.Fatal(e)
		}
	}
	ln, err := net.Listen("unix", managerSocket)
	if err != nil {
		log.Fatal(err)
	}
	defer ln.Close()
	if err = os.Chmod(managerSocket, 0600); err != nil {
		log.Fatal(err)
	}
	logger := NewLogger(1000)
	proc := NewProcessManager(*bin, *cfgPath, logger)
	cfg := NewConfigManager(*cfgPath, *bin)
	h := NewHandler(proc, cfg, logger)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/config", h.HandleConfig)
	mux.HandleFunc("/api/service/start", h.HandleStart)
	mux.HandleFunc("/api/service/stop", h.HandleStop)
	mux.HandleFunc("/api/service/restart", h.HandleRestart)
	mux.HandleFunc("/api/service/status", h.HandleStatus)
	mux.HandleFunc("/api/proxy/status", h.HandleProxyStatus)
	mux.HandleFunc("/api/logs", h.HandleLogs)
	assets, _ := fs.Sub(webFS, "web")
	mux.Handle("/", http.FileServer(http.FS(assets)))
	s := &http.Server{Handler: mux, ReadTimeout: 10 * time.Second, WriteTimeout: 38 * time.Second, IdleTimeout: 20 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if _, err := os.Stat(filepath.Join(filepath.Dir(*cfgPath), "stopped")); os.IsNotExist(err) {
		if e := proc.Start(); e != nil {
			logger.Add(e.Error())
		}
	}
	supervisorDone := make(chan struct{})
	go func() { defer close(supervisorDone); h.supervise(ctx) }()
	done := make(chan struct{})
	go func() {
		defer close(done)
		<-ctx.Done()
		grace, cancel := context.WithTimeout(context.Background(), 35*time.Second)
		defer cancel()
		s.Shutdown(grace)
	}()
	if err = s.Serve(ln); err != http.ErrServerClosed {
		log.Print(err)
		stop()
	}
	<-done
	<-supervisorDone
	proc.Stop()
}
