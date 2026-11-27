package client

import (
	"net"
	"net/http"
	"os"
	"time"

	httppkg "github.com/fatedier/frp/pkg/util/http"
)

// ServeDSMStatus exposes only the status endpoint inside the package-private directory.
func (s *Service) ServeDSMStatus(path string) (func(), error) {
	if fi, e := os.Lstat(path); e == nil && fi.Mode()&os.ModeSocket != 0 {
		if e = os.Remove(path); e != nil {
			return nil, e
		}
	}
	l, e := net.Listen("unix", path)
	if e != nil {
		return nil, e
	}
	if e = os.Chmod(path, 0600); e != nil {
		l.Close()
		return nil, e
	}
	m := http.NewServeMux()
	m.HandleFunc("GET /api/status", httppkg.MakeHTTPHandlerFunc(newAPIController(s).Status))
	server := &http.Server{Handler: m, ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second}
	go server.Serve(l)
	return func() { server.Close(); l.Close() }, nil
}
