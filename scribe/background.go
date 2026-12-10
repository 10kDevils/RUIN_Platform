package main

// Running hidden: one copy at a time, logging to a file, and a small local
// control line (127.0.0.1 only) so a later double-click can see that it's
// running, show its status, or stop it before an update.

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const controlAddr = "127.0.0.1:47821"

var (
	logOut  io.Writer = os.Stdout
	stateMu sync.Mutex
	state   = statusInfo{Version: version}
)

type statusInfo struct {
	Version    string `json:"version"`
	Started    string `json:"started"`
	Watching   string `json:"watching"`
	LastUpload string `json:"lastUpload"`
	LastError  string `json:"lastError"`
}

func logf(f string, a ...any) {
	fmt.Fprintf(logOut, "%s  %s\n", time.Now().Format("Jan 2 15:04:05"), fmt.Sprintf(f, a...))
}

func setState(fn func(*statusInfo)) {
	stateMu.Lock()
	fn(&state)
	stateMu.Unlock()
}

func logPath() string { return filepath.Join(filepath.Dir(configPath()), "scribe.log") }

// Background runs write to scribe.log next to the config (kept under 1 MB).
func useLogFile() {
	p := logPath()
	_ = os.MkdirAll(filepath.Dir(p), 0o700)
	if st, err := os.Stat(p); err == nil && st.Size() > 1<<20 {
		_ = os.Rename(p, p+".old")
	}
	if f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		logOut = f
	}
}

// claimInstance returns a listener when no other Scribe is running.
func claimInstance() (net.Listener, bool) {
	l, err := net.Listen("tcp", controlAddr)
	if err != nil {
		return nil, false
	}
	return l, true
}

func serveControl(l net.Listener) {
	setState(func(s *statusInfo) { s.Started = time.Now().Format("Jan 2 15:04") })
	go func() {
		for {
			conn, err := l.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				_ = c.SetDeadline(time.Now().Add(5 * time.Second))
				line, _ := bufio.NewReader(c).ReadString('\n')
				switch strings.TrimSpace(line) {
				case "status":
					stateMu.Lock()
					b, _ := json.Marshal(state)
					stateMu.Unlock()
					_, _ = c.Write(append(b, '\n'))
				case "quit":
					_, _ = c.Write([]byte("bye\n"))
					logf("Stopped (asked to quit).")
					go func() { time.Sleep(200 * time.Millisecond); os.Exit(0) }()
				}
			}(conn)
		}
	}()
}

func ask(cmd string) (string, error) {
	conn, err := net.DialTimeout("tcp", controlAddr, 2*time.Second)
	if err != nil {
		return "", err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := conn.Write([]byte(cmd + "\n")); err != nil {
		return "", err
	}
	return bufio.NewReader(conn).ReadString('\n')
}

// runningStatus is the hidden Scribe's status, or nil if none is running.
func runningStatus() *statusInfo {
	line, err := ask("status")
	if err != nil {
		return nil
	}
	var s statusInfo
	if json.Unmarshal([]byte(line), &s) != nil {
		return &statusInfo{Version: "older version"}
	}
	return &s
}

// stopRunning asks a running Scribe to quit and waits until it has.
func stopRunning() bool {
	if _, err := ask("quit"); err != nil {
		return false
	}
	for i := 0; i < 50; i++ {
		time.Sleep(100 * time.Millisecond)
		if l, ok := claimInstance(); ok {
			l.Close()
			return true
		}
	}
	return true
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".new"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	var last error
	for i := 0; i < 20; i++ { // the old copy may take a moment to let go of the file
		if last = os.Rename(tmp, dst); last == nil {
			return nil
		}
		time.Sleep(250 * time.Millisecond)
	}
	return last
}

func samePath(a, b string) bool {
	aa, _ := filepath.Abs(a)
	bb, _ := filepath.Abs(b)
	return strings.EqualFold(filepath.Clean(aa), filepath.Clean(bb))
}

// markWindowless flips a Windows program's subsystem from console (3) to
// windowed (2), so Windows starts that copy without opening a window.
func markWindowless(exe []byte) error {
	if len(exe) < 0x40 || exe[0] != 'M' || exe[1] != 'Z' {
		return errors.New("not a Windows program")
	}
	pe := int(exe[0x3c]) | int(exe[0x3d])<<8 | int(exe[0x3e])<<16 | int(exe[0x3f])<<24
	sub := pe + 24 + 68 // PE signature + COFF header, then Subsystem in the optional header
	if pe <= 0 || sub+2 > len(exe) || string(exe[pe:pe+4]) != "PE\x00\x00" {
		return errors.New("not a Windows program")
	}
	if exe[sub] != 2 && exe[sub] != 3 {
		return fmt.Errorf("unexpected program type %d", exe[sub])
	}
	exe[sub], exe[sub+1] = 2, 0
	return nil
}
