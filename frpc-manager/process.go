package main

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
)

type ProcessManager struct {
	frpcBin, configPath string
	logger              *Logger
	mu                  sync.Mutex
	cmd                 *exec.Cmd
	done                chan struct{}
	startTime           time.Time
}

func NewProcessManager(bin, path string, l *Logger) *ProcessManager {
	return &ProcessManager{frpcBin: bin, configPath: path, logger: l}
}
func (p *ProcessManager) socket() string {
	return filepath.Join(filepath.Dir(p.configPath), ".manager", "status.sock")
}
func (p *ProcessManager) Start() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.cmd != nil {
		return nil
	}
	cmd := exec.Command(p.frpcBin, "-c", p.configPath)
	cmd.Dir = filepath.Dir(p.configPath)
	cmd.Env = append(os.Environ(), "FRPC_DSM_STATUS_SOCKET="+p.socket())
	setupChild(cmd)
	// os/exec waits for its copy loops before returning from Wait.
	out, ow := io.Pipe()
	errs, ew := io.Pipe()
	cmd.Stdout = ow
	cmd.Stderr = ew
	if e := cmd.Start(); e != nil {
		ow.Close()
		ew.Close()
		out.Close()
		errs.Close()
		return e
	}
	go p.capture(out)
	go p.capture(errs)
	p.cmd = cmd
	p.done = make(chan struct{})
	p.startTime = time.Now()
	p.logger.Add(fmt.Sprintf("frpc started (PID %d)", cmd.Process.Pid))
	go func() {
		e := cmd.Wait()
		ow.Close()
		ew.Close()
		p.mu.Lock()
		defer p.mu.Unlock()
		p.cmd = nil
		if e != nil {
			p.logger.Add("frpc exited: " + e.Error())
		} else {
			p.logger.Add("frpc stopped")
		}
		close(p.done)
	}()
	return nil
}
func (p *ProcessManager) capture(r *io.PipeReader) {
	defer r.Close()
	br := bufio.NewReaderSize(r, 32<<10)
	for {
		line, _, e := br.ReadLine()
		if len(line) > 0 {
			p.logger.Add(string(line))
		}
		if e != nil {
			return
		}
	}
}
func (p *ProcessManager) Stop() error {
	p.mu.Lock()
	cmd, done := p.cmd, p.done
	p.mu.Unlock()
	if cmd == nil {
		return nil
	}
	if e := cmd.Process.Signal(os.Interrupt); e != nil {
		_ = cmd.Process.Kill()
	}
	select {
	case <-done:
		return nil
	case <-time.After(5 * time.Second):
		_ = cmd.Process.Kill()
	}
	select {
	case <-done:
		return nil
	case <-time.After(2 * time.Second):
		return fmt.Errorf("timed out stopping frpc")
	}
}
func (p *ProcessManager) Restart() error {
	if e := p.Stop(); e != nil {
		return e
	}
	if e := p.Start(); e != nil {
		return e
	}
	p.mu.Lock()
	done := p.done
	p.mu.Unlock()
	select {
	case <-done:
		return fmt.Errorf("frpc exited during startup (see logs)")
	case <-time.After(1200 * time.Millisecond):
		return nil
	}
}
func (p *ProcessManager) snapshot() (int, time.Duration) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.cmd == nil {
		return 0, 0
	}
	return p.cmd.Process.Pid, time.Since(p.startTime)
}
func (p *ProcessManager) IsRunning() bool { pid, _ := p.snapshot(); return pid != 0 }
