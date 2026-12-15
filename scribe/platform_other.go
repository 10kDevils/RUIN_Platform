//go:build !windows

package main

// Linux and the Steam Deck: a systemd user service, which runs in both
// Desktop Mode and Game Mode once the Deck is on. No root needed.

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

func ensureConsole() {}

func installDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".local", "bin")
}

func installedExe() string { return filepath.Join(installDir(), "ruin-scribe") }

func unitPath() string {
	dir, _ := os.UserConfigDir()
	return filepath.Join(dir, "systemd", "user", "ruin-scribe.service")
}

const unit = `[Unit]
Description=RUIN Scribe (uploads RUIN Muster events to the RUIN Platform)
After=network-online.target

[Service]
ExecStart=%s run --background
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
`

func install() error {
	if runtime.GOOS != "linux" {
		return errors.New("automatic start-up is set up on Windows and Linux / Steam Deck only")
	}
	stopRunning()
	if err := os.MkdirAll(installDir(), 0o755); err != nil {
		return err
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	dst := installedExe()
	if !samePath(self, dst) {
		if err := copyFile(self, dst); err != nil {
			return fmt.Errorf("copying to %s: %w", dst, err)
		}
	}
	if err := os.MkdirAll(filepath.Dir(unitPath()), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(unitPath(), []byte(fmt.Sprintf(unit, dst)), 0o644); err != nil {
		return err
	}
	for _, args := range [][]string{{"--user", "daemon-reload"}, {"--user", "enable", "--now", "ruin-scribe.service"}} {
		if out, err := exec.Command("systemctl", args...).CombinedOutput(); err != nil {
			return fmt.Errorf("systemctl %v: %v %s", args, err, out)
		}
	}
	return nil
}

func uninstall() error {
	_ = exec.Command("systemctl", "--user", "disable", "--now", "ruin-scribe.service").Run()
	stopRunning()
	_ = os.Remove(unitPath())
	_ = exec.Command("systemctl", "--user", "daemon-reload").Run()
	fmt.Println("RUIN Scribe stopped and won't start by itself any more.")
	return nil
}

// The copy install() made (its folder is shared with other programs).
func programFiles() ([]string, string) { return []string{installedExe()}, "" }

func autostartName() string { return "starts when you log in" }
