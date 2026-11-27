package main

import (
	"context"
	"time"
)

// Bounded recovery after an unexpected child exit. A new explicit service/config
// operation resets the budget; a persisted stop always wins.
func (h *Handler) supervise(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	attempts := 0
	var next time.Time
	var generation uint64
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-tick.C:
			h.change.Lock()
			if generation != h.generation {
				generation = h.generation
				attempts = 0
				next = time.Time{}
			}
			pid, up := h.proc.snapshot()
			if !h.desired() || up >= time.Minute {
				attempts = 0
				next = time.Time{}
			}
			if ctx.Err() == nil && pid == 0 && h.desired() && attempts < 5 {
				if next.IsZero() {
					next = now.Add(2 * time.Second)
				}
				if !now.Before(next) {
					attempts++
					// Do not loop on malformed files edited outside the manager.
					if err := h.cfg.verify(h.cfg.path); err != nil {
						h.logger.Add("automatic restart suspended: invalid config")
						attempts = 5
					} else if err := h.proc.Start(); err != nil {
						h.logger.Add(err.Error())
					}
					next = now.Add(time.Second * time.Duration(2<<attempts))
					if attempts == 5 {
						h.logger.Add("automatic restart budget used; save or restart to retry")
					}
				}
			}
			h.change.Unlock()
		}
	}
}
