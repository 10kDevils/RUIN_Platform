//go:build windows

package main

// Windows: the exe is built as a windowed app (-H=windowsgui), so running
// hidden shows nothing at all. When a person runs it, it opens (or borrows)
// a console window for its questions. "Start with Windows" is a per-user Run
// entry: no administrator rights needed.

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
const runName = "RUIN Scribe"

var kernel32 = syscall.NewLazyDLL("kernel32.dll")

// ensureConsole gives the Scribe a console window for interactive use.
func ensureConsole() {
	attach := kernel32.NewProc("AttachConsole")
	alloc := kernel32.NewProc("AllocConsole")
	if r, _, _ := attach.Call(uintptr(^uint32(0))); r == 0 { // ATTACH_PARENT_PROCESS
		if r, _, _ := alloc.Call(); r == 0 {
			return
		}
	}
	if f, err := os.OpenFile("CONOUT$", os.O_RDWR, 0); err == nil {
		os.Stdout, os.Stderr = f, f
		logOut = f
	}
	if f, err := os.OpenFile("CONIN$", os.O_RDWR, 0); err == nil {
		os.Stdin = f
	}
}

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
	value := fmt.Sprintf(`"%s" run --background`, dst)
	if out, err := hidden(exec.Command("reg", "add", runKey, "/v", runName, "/t", "REG_SZ", "/d", value, "/f")).CombinedOutput(); err != nil {
		return fmt.Errorf("adding it to Windows start-up: %v %s", err, out)
	}
	cmd := hidden(exec.Command(dst, "run", "--background"))
	cmd.SysProcAttr.CreationFlags |= 0x00000008 | 0x00000200 // DETACHED_PROCESS, CREATE_NEW_PROCESS_GROUP
	return cmd.Start()
}

func uninstall() error {
	stopRunning()
	_ = hidden(exec.Command("reg", "delete", runKey, "/v", runName, "/f")).Run()
	fmt.Printf("RUIN Scribe stopped and won't start with Windows any more.\nYou can delete %s if you like.\n", installDir())
	return nil
}

func autostartName() string { return "starts with Windows" }
