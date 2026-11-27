package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

type ConfigManager struct {
	path, bin string
	verify    func(string) error
}

func NewConfigManager(path, bin string) *ConfigManager {
	c := &ConfigManager{path: path, bin: bin}
	c.verify = func(p string) error {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, bin, "verify", "-c", p)
		cmd.Dir = filepath.Dir(path)
		if e := cmd.Run(); e != nil {
			return fmt.Errorf("frpc verify rejected configuration or timed out")
		}
		return nil
	}
	return c
}
func (c *ConfigManager) Read() (string, error) { b, e := os.ReadFile(c.path); return string(b), e }
func revision(s string) string                 { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }
func staged(path, data string) (string, error) {
	f, e := os.CreateTemp(filepath.Dir(path), ".frpc-*.toml")
	if e != nil {
		return "", e
	}
	p := f.Name()
	_, e = f.WriteString(data)
	if e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e == nil {
		e = ce
	}
	if e != nil {
		os.Remove(p)
		return "", e
	}
	return p, nil
}
func atomicWrite(path, data string) error {
	p, e := staged(path, data)
	if e != nil {
		return e
	}
	defer os.Remove(p)
	return os.Rename(p, path)
}
func (c *ConfigManager) Write(content, previous string) error {
	if len(content) > maxConfig || strings.TrimSpace(content) == "" {
		return fmt.Errorf("empty or oversized configuration")
	}
	p, e := staged(c.path, content)
	if e != nil {
		return e
	}
	defer os.Remove(p)
	if e = c.verify(p); e != nil {
		return e
	}
	if previous == content {
		return nil
	}
	if e = atomicWrite(c.path+".bak", previous); e != nil {
		return e
	}
	return os.Rename(p, c.path)
}
