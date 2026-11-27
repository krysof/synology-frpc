package main

import (
	"sync"
)

type Logger struct {
	lines []string
	size  int
	pos   int
	count int
	mu    sync.RWMutex
}

func NewLogger(size int) *Logger {
	return &Logger{
		lines: make([]string, size),
		size:  size,
	}
}

func (l *Logger) Add(line string) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.lines[l.pos] = line
	l.pos = (l.pos + 1) % l.size
	if l.count < l.size {
		l.count++
	}
}

func (l *Logger) GetAll() []string {
	l.mu.RLock()
	defer l.mu.RUnlock()

	if l.count == 0 {
		return nil
	}

	result := make([]string, 0, l.count)
	if l.count < l.size {
		result = append(result, l.lines[:l.count]...)
	} else {
		result = append(result, l.lines[l.pos:]...)
		result = append(result, l.lines[:l.pos]...)
	}
	return result
}

func (l *Logger) GetRecent(n int) []string {
	all := l.GetAll()
	if len(all) <= n {
		return all
	}
	return all[len(all)-n:]
}
