//go:build !linux

package main

import "os/exec"

func setupChild(*exec.Cmd) {}
