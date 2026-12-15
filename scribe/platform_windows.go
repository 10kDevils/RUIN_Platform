//go:build windows

package main

// Windows: ruin-scribe.exe is an ordinary console program, so its questions
// work like any command window. To run hidden, install writes a second copy,
// ruin-scribe-hidden.exe, marked as a windowed program (one byte in its
// header), which Windows starts with no window at all. "Start with Windows"
// is a per-user Run entry for that copy: no administrator rights needed.

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
const runName = "RUIN Scribe"

// ensureConsole: the Scribe is an ordinary console program, so Windows gives
// it a normal window (with keyboard focus) when someone runs it.
func ensureConsole() {}

func hidden(cmd *exec.Cmd) *exec.Cmd {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	return cmd
}

func installDir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base, _ = os.UserConfigDir()
	}
	return filepath.Join(base, "RUIN Scribe")
}

func installedExe() string { return filepath.Join(installDir(), "ruin-scribe.exe") }
func hiddenExe() string    { return filepath.Join(installDir(), "ruin-scribe-hidden.exe") }

func install() error {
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
	raw, err := os.ReadFile(dst)
	if err != nil {
		return err
	}
	if err := markWindowless(raw); err != nil {
		return err
	}
	tmp := hiddenExe() + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o755); err != nil {
		return err
	}
	if err := copyFile(tmp, hiddenExe()); err != nil {
		return fmt.Errorf("writing %s: %w", hiddenExe(), err)
	}
	_ = os.Remove(tmp)
	value := fmt.Sprintf(`"%s" run --background`, hiddenExe())
	if out, err := hidden(exec.Command("reg", "add", runKey, "/v", runName, "/t", "REG_SZ", "/d", value, "/f")).CombinedOutput(); err != nil {
		return fmt.Errorf("adding it to Windows start-up: %v %s", err, out)
	}
	cmd := hidden(exec.Command(hiddenExe(), "run", "--background"))
	cmd.SysProcAttr.CreationFlags |= 0x00000008 | 0x00000200 // DETACHED_PROCESS, CREATE_NEW_PROCESS_GROUP
	return cmd.Start()
}

func uninstall() error {
	stopRunning()
	_ = hidden(exec.Command("reg", "delete", runKey, "/v", runName, "/f")).Run()
	fmt.Println("RUIN Scribe stopped and won't start with Windows any more.")
	return nil
}

// The copies install() made, and their folder (removed once empty).
func programFiles() ([]string, string) {
	return []string{installedExe(), hiddenExe(), hiddenExe() + ".tmp"}, installDir()
}

func autostartName() string { return "starts with Windows" }
