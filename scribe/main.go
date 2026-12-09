// RUIN Scribe: uploads the RUIN Muster events your game saved to the RUIN
// Platform, which mirrors them to Discord. Runs on Windows, Linux and the
// Steam Deck. WoW writes its saved files when you log out or /reload, so
// that's when the Scribe sees new data.
//
//	ruin-scribe                 first run asks for the server and token, then keeps watching
//	ruin-scribe setup URL TOKEN save the server and token
//	ruin-scribe add-path PATH   watch a WoW folder (or a RUIN_Muster.lua) it didn't find itself
//	ruin-scribe once            upload now and exit
//	ruin-scribe status          show what it watches
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
)

const version = "0.1.1"

// WoW names a saved file after the addon (RUIN_Muster), not the variable in it (RUIN_MusterDB).
const svName = "RUIN_Muster.lua"

type Config struct {
	Server string   `json:"server"`
	Token  string   `json:"token"`
	Paths  []string `json:"paths,omitempty"` // extra WoW folders or saved files
}

func configPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = "."
	}
	return filepath.Join(dir, "ruin-scribe", "config.json")
}

func loadConfig() (*Config, error) {
	b, err := os.ReadFile(configPath())
	if err != nil {
		return nil, err
	}
	var c Config
	return &c, json.Unmarshal(b, &c)
}

func (c *Config) save() error {
	p := configPath()
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	return os.WriteFile(p, b, 0o600)
}

// ---------------------------------------------------------------------------
// Finding the saved files
// ---------------------------------------------------------------------------

// Folders a World of Warcraft install might be in.
func wowRoots() []string {
	var roots []string
	home, _ := os.UserHomeDir()
	if runtime.GOOS == "windows" {
		for _, d := range "CDEFGH" {
			for _, rel := range []string{`Program Files (x86)\World of Warcraft`, `Program Files\World of Warcraft`,
				`World of Warcraft`, `Games\World of Warcraft`, `Battle.net\World of Warcraft`, `Blizzard\World of Warcraft`} {
				roots = append(roots, fmt.Sprintf(`%c:\%s`, d, rel))
			}
		}
		return roots
	}
	// Linux and the Steam Deck: Wine / Proton prefixes
	prefixes := []string{
		filepath.Join(home, "Games"), filepath.Join(home, ".wine"),
		filepath.Join(home, ".local/share/lutris"), filepath.Join(home, ".var/app"),
	}
	for _, steam := range []string{".steam/steam", ".local/share/Steam", ".var/app/com.valvesoftware.Steam/data/Steam"} {
		matches, _ := filepath.Glob(filepath.Join(home, steam, "steamapps/compatdata/*/pfx"))
		prefixes = append(prefixes, matches...)
	}
	matches, _ := filepath.Glob("/run/media/*/*/steamapps/compatdata/*/pfx")
	prefixes = append(prefixes, matches...)
	for _, pfx := range prefixes {
		for _, pat := range []string{"drive_c/Program Files (x86)/World of Warcraft", "drive_c/Program Files/World of Warcraft",
			"*/drive_c/Program Files (x86)/World of Warcraft", "*/drive_c/Program Files/World of Warcraft",
			"*/*/drive_c/Program Files (x86)/World of Warcraft"} {
			m, _ := filepath.Glob(filepath.Join(pfx, pat))
			roots = append(roots, m...)
		}
	}
	return roots
}

// Every RUIN_Muster.lua under a WoW folder (any game flavor, any account),
// a game flavor folder, a WTF folder, or the file itself.
func savedFilesUnder(p string) []string {
	if strings.EqualFold(filepath.Base(p), svName) {
		if _, err := os.Stat(p); err == nil {
			return []string{p}
		}
		return nil
	}
	var out []string
	for _, pat := range []string{"*/WTF/Account/*/SavedVariables/" + svName, "WTF/Account/*/SavedVariables/" + svName, "Account/*/SavedVariables/" + svName} {
		m, _ := filepath.Glob(filepath.Join(p, pat))
		out = append(out, m...)
	}
	return out
}

func (c *Config) files() []string {
	seen := map[string]bool{}
	var out []string
	for _, root := range append(wowRoots(), c.Paths...) {
		for _, f := range savedFilesUnder(root) {
			if abs, err := filepath.Abs(f); err == nil && !seen[strings.ToLower(abs)] {
				seen[strings.ToLower(abs)] = true
				out = append(out, abs)
			}
		}
	}
	sort.Strings(out)
	return out
}

// The newest saved file: every RUIN account holds the same org events, so
// the most recently written one is the most up to date.
func newest(files []string) (string, time.Time) {
	var best string
	var bestT time.Time
	for _, f := range files {
		if st, err := os.Stat(f); err == nil && st.ModTime().After(bestT) {
			best, bestT = f, st.ModTime()
		}
	}
	return best, bestT
}

// ---------------------------------------------------------------------------
// Reading and uploading
// ---------------------------------------------------------------------------

func readEvents(path string) ([]any, error) {
	src, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	vars, err := ParseSavedVariables(src)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", filepath.Base(path), err)
	}
	db, _ := vars["RUIN_MusterDB"].(map[string]any)
	if db == nil {
		return []any{}, nil
	}
	var events []any
	switch evs := db["events"].(type) {
	case map[string]any:
		for _, e := range evs {
			if m, ok := e.(map[string]any); ok && m["practice"] != true {
				events = append(events, m)
			}
		}
	case []any:
		events = evs
	}
	if events == nil {
		events = []any{}
	}
	return events, nil
}

type uploadResult struct {
	OK      bool   `json:"ok"`
	Events  int    `json:"events"`
	Changed int    `json:"changed"`
	Ignored string `json:"ignored"`
	Error   string `json:"error"`
}

func upload(c *Config, path string, mtime time.Time) (*uploadResult, error) {
	events, err := readEvents(path)
	if err != nil {
		return nil, err
	}
	body, _ := json.Marshal(map[string]any{"scribe": version, "snap": mtime.Unix(), "events": events})
	req, _ := http.NewRequest("POST", strings.TrimRight(c.Server, "/")+"/ingest", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+c.Token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "ruin-scribe/"+version)
	res, err := (&http.Client{Timeout: 60 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	var r uploadResult
	_ = json.Unmarshal(raw, &r)
	if res.StatusCode != 200 {
		if r.Error == "" {
			r.Error = strings.TrimSpace(string(raw))
		}
		return nil, fmt.Errorf("server said %d: %s", res.StatusCode, r.Error)
	}
	return &r, nil
}

func logf(f string, a ...any) { fmt.Printf("%s  %s\n", time.Now().Format("15:04:05"), fmt.Sprintf(f, a...)) }

func syncNow(c *Config) (time.Time, error) {
	path, mtime := newest(c.files())
	if path == "" {
		return time.Time{}, errors.New("no " + svName + " found: log in once with RUIN Muster on, or use add-path")
	}
	r, err := upload(c, path, mtime)
	if err != nil {
		return time.Time{}, err
	}
	if r.Ignored != "" {
		logf("Already up to date (%s).", r.Ignored)
	} else {
		logf("Uploaded %d events from %s (%d changed).", r.Events, shortPath(path), r.Changed)
	}
	return mtime, nil
}

func shortPath(p string) string {
	parts := strings.Split(filepath.ToSlash(p), "/")
	for i, s := range parts {
		if s == "Account" && i+1 < len(parts) {
			flavor := ""
			if i >= 2 {
				flavor = parts[i-2] + " "
			}
			return flavor + "account " + parts[i+1]
		}
	}
	return p
}

func watch(c *Config) {
	logf("RUIN Scribe %s watching for saved RUIN Muster data. Leave this running while you play.", version)
	files := c.files()
	if len(files) == 0 {
		logf("No %s found yet. It appears after you log in with RUIN Muster on and log out or /reload.", svName)
	}
	for _, f := range files {
		logf("Watching %s", shortPath(f))
	}
	var sent time.Time
	lastScan := time.Now()
	for {
		if time.Since(lastScan) > 5*time.Minute { // pick up new accounts or installs
			files, lastScan = c.files(), time.Now()
		}
		path, mtime := newest(files)
		// wait until the game has finished writing
		if path != "" && mtime.After(sent) && time.Since(mtime) > 3*time.Second {
			if _, err := syncNow(c); err != nil {
				logf("Upload failed: %v (will retry)", err)
				time.Sleep(60 * time.Second)
				continue
			}
			sent = mtime
		}
		time.Sleep(10 * time.Second)
	}
}

func prompt(r *bufio.Reader, q string) string {
	fmt.Print(q)
	s, _ := r.ReadString('\n')
	return strings.TrimSpace(s)
}

func checkServer(server string) error {
	res, err := (&http.Client{Timeout: 15 * time.Second}).Get(strings.TrimRight(server, "/") + "/health")
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("server answered %d", res.StatusCode)
	}
	return nil
}

func setup(c *Config, server, token string) error {
	if !strings.HasPrefix(server, "http") {
		server = "https://" + server
	}
	if err := checkServer(server); err != nil {
		return fmt.Errorf("can't reach %s: %w", server, err)
	}
	c.Server, c.Token = strings.TrimRight(server, "/"), token
	if err := c.save(); err != nil {
		return err
	}
	fmt.Println("Saved. Found these RUIN Muster files:")
	for _, f := range c.files() {
		fmt.Println("  " + f)
	}
	return nil
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "Error:", err)
	if runtime.GOOS == "windows" && len(os.Args) == 1 {
		fmt.Println("Press Enter to close.")
		bufio.NewReader(os.Stdin).ReadString('\n')
	}
	os.Exit(1)
}

func main() {
	c, err := loadConfig()
	if err != nil {
		c = &Config{}
	}
	cmd := ""
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	switch cmd {
	case "setup":
		if len(os.Args) != 4 {
			fail(errors.New("usage: ruin-scribe setup <server URL> <token>"))
		}
		if err := setup(c, os.Args[2], os.Args[3]); err != nil {
			fail(err)
		}
	case "add-path":
		if len(os.Args) != 3 {
			fail(errors.New("usage: ruin-scribe add-path <WoW folder or RUIN_Muster.lua>"))
		}
		found := savedFilesUnder(os.Args[2])
		if len(found) == 0 {
			fail(fmt.Errorf("no %s under %s", svName, os.Args[2]))
		}
		c.Paths = append(c.Paths, os.Args[2])
		if err := c.save(); err != nil {
			fail(err)
		}
		fmt.Printf("Added. %d file(s) found there.\n", len(found))
	case "once":
		if c.Server == "" {
			fail(errors.New("run setup first"))
		}
		if _, err := syncNow(c); err != nil {
			fail(err)
		}
	case "status":
		fmt.Printf("RUIN Scribe %s\nConfig: %s\nServer: %s\n", version, configPath(), c.Server)
		for _, f := range c.files() {
			st, _ := os.Stat(f)
			fmt.Printf("  %s (saved %s)\n", f, st.ModTime().Format("Jan 2 15:04"))
		}
	case "version", "--version":
		fmt.Println(version)
	case "", "run":
		if c.Server == "" || c.Token == "" {
			in := bufio.NewReader(os.Stdin)
			fmt.Println("RUIN Scribe first-time setup. Your RUIN admin gives you both of these.")
			if err := setup(c, prompt(in, "Server address: "), prompt(in, "Scribe token: ")); err != nil {
				fail(err)
			}
		}
		watch(c)
	default:
		fail(fmt.Errorf("unknown command %q (setup, add-path, once, status, run)", cmd))
	}
}
