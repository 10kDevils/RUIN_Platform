// RUIN Scribe: uploads the RUIN Muster events your game saved to the RUIN
// Platform, which mirrors them to Discord. Runs on Windows, Linux and the
// Steam Deck. WoW writes its saved files when you log out or /reload, so
// that's when the Scribe sees new data.
//
//	ruin-scribe                 asks for the server and token the first time, then offers to
//	                            run hidden and start by itself (or shows that it's running)
//	ruin-scribe install         run hidden from now on and start with Windows / at login
//	ruin-scribe uninstall       stop it and don't start by itself any more
//	                            (uninstall --all: also delete its files, settings, token and log;
//	                            double-clicking it offers the same: type uninstall)
//	ruin-scribe run             watch in this window (run --background: hidden, logs to a file)
//	ruin-scribe setup URL TOKEN save the server and token
//	ruin-scribe test-server URL TOKEN   also upload to a test bot (test-server off stops it)
//	ruin-scribe add-path PATH   watch a WoW folder (or a RUIN_Muster.lua) it didn't find itself
//	ruin-scribe once            upload now and exit
//	ruin-scribe status          show what it watches and whether it's running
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
	"strconv"
	"strings"
	"time"
)

const version = "0.1.10"

// WoW names a saved file after the addon (RUIN_Muster), not the variable in it (RUIN_MusterDB).
const svName = "RUIN_Muster.lua"

type Config struct {
	Server string   `json:"server"`
	Token  string   `json:"token"`
	Paths  []string `json:"paths,omitempty"` // extra WoW folders or saved files
	// A second, test bot that gets the same uploads. Nothing comes back from
	// it: only Server's Discord sign-ups and events go into the game, since
	// Muster shares whatever it reads with the whole org.
	TestServer string `json:"testServer,omitempty"`
	TestToken  string `json:"testToken,omitempty"`
}

// testConfig is the test bot as a Config of its own, or nil if there's none.
func (c *Config) testConfig() *Config {
	if c.TestServer == "" || c.TestToken == "" {
		return nil
	}
	return &Config{Server: c.TestServer, Token: c.TestToken, Paths: c.Paths}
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

// Rosters: RUIN Core keeps every other guild's roster (RUIN_DB.orgRosters)
// and saves your own guild's at logout or reload (RUIN_DB.ownRoster), in
// RUIN_Core.lua beside RUIN_Muster.lua.
const coreName = "RUIN_Core.lua"

type rosterMember struct {
	Name   string `json:"n"`
	Level  int    `json:"l"`
	Class  string `json:"c"`
	Online bool   `json:"on"`
	Hours  *int   `json:"h,omitempty"` // hours since last online, when offline
	GUID   string `json:"g,omitempty"` // character ID (rosters from RUIN versions that share them)
}

func validGUID(g string) string {
	if len(g) > 7 && len(g) <= 32 && strings.HasPrefix(g, "Player-") {
		return g
	}
	return ""
}

type guildRoster struct {
	Guild   string         `json:"guild"`
	T       int64          `json:"t"`
	Members []rosterMember `json:"members"`
}

func num(v any) (int, bool) {
	f, ok := v.(float64)
	return int(f), ok
}

func readRosters(path string) ([]guildRoster, error) {
	src, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	vars, err := ParseSavedVariables(src)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", filepath.Base(path), err)
	}
	db, _ := vars["RUIN_DB"].(map[string]any)
	if db == nil {
		return nil, nil
	}
	var out []guildRoster
	if or, ok := db["orgRosters"].(map[string]any); ok {
		guilds, _ := or["guilds"].(map[string]any)
		for name, g := range guilds {
			gm, _ := g.(map[string]any)
			t, _ := num(gm["t"])
			r := guildRoster{Guild: name, T: int64(t)}
			for _, m := range asList(gm["members"]) {
				mm, _ := m.(map[string]any)
				n, _ := mm["name"].(string)
				if n == "" {
					continue
				}
				lv, _ := num(mm["level"])
				c, _ := mm["class"].(string)
				on, _ := mm["online"].(bool)
				g, _ := mm["guid"].(string)
				rm := rosterMember{Name: n, Level: lv, Class: c, Online: on, GUID: validGUID(g)}
				if h, ok := num(mm["hours"]); ok && !on {
					rm.Hours = &h
				}
				r.Members = append(r.Members, rm)
			}
			out = append(out, r)
		}
	}
	if own, ok := db["ownRoster"].(map[string]any); ok {
		name, _ := own["guild"].(string)
		t, _ := num(own["t"])
		if name != "" {
			r := guildRoster{Guild: name, T: int64(t)}
			for _, l := range asList(own["lines"]) {
				line, _ := l.(string)
				// name, level, class, zone, rank, note, state (0 offline), hours offline, character ID
				f := strings.Split(line, "\t")
				if len(f) < 7 || f[0] == "" {
					continue
				}
				lv, _ := strconv.Atoi(f[1])
				rm := rosterMember{Name: f[0], Level: lv, Class: f[2], Online: f[6] != "0" && f[6] != ""}
				if len(f) >= 8 && !rm.Online {
					if h, err := strconv.Atoi(f[7]); err == nil {
						rm.Hours = &h
					}
				}
				if len(f) >= 9 {
					rm.GUID = validGUID(f[8])
				}
				r.Members = append(r.Members, rm)
			}
			// your own guild, if also in the shared list, comes from here: it's fresher
			kept := out[:0]
			for _, g := range out {
				if g.Guild != name {
					kept = append(kept, g)
				}
			}
			out = append(kept, r)
		}
	}
	return out, nil
}

func asList(v any) []any {
	switch x := v.(type) {
	case []any:
		return x
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		out := make([]any, 0, len(x))
		for _, k := range keys {
			out = append(out, x[k])
		}
		return out
	}
	return nil
}

type uploadResult struct {
	OK      bool   `json:"ok"`
	Events  int    `json:"events"`
	Changed int    `json:"changed"`
	Rosters int    `json:"rosters"`
	Ignored string `json:"ignored"`
	Error   string `json:"error"`
}

func upload(c *Config, path string, mtime time.Time) (*uploadResult, error) {
	events, err := readEvents(path)
	if err != nil {
		return nil, err
	}
	rosters, err := readRosters(filepath.Join(filepath.Dir(path), coreName))
	if err != nil {
		logf("Couldn't read rosters (%v); sending events only.", err)
		rosters = nil
	}
	payload := map[string]any{"scribe": version, "snap": mtime.Unix(), "events": events}
	if rosters != nil {
		payload["rosters"] = rosters
	}
	if links := readLinks(path); len(links) > 0 {
		payload["links"] = links
	}
	if seen := readSeen(path); len(seen) > 0 {
		payload["seen"] = seen
	}
	body, _ := json.Marshal(payload)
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
		logf("Uploaded %d events and %d guild rosters from %s (%d changed).", r.Events, r.Rosters, shortPath(path), r.Changed)
	}
	setState(func(s *statusInfo) {
		s.LastUpload = time.Now().Format("Jan 2 15:04")
		s.LastError = ""
		s.Watching = shortPath(path)
	})
	return mtime, nil
}

// syncTest sends the same save to the test bot, if there is one. Its problems
// are only logged: they never hold up, or show as a problem with, the real one.
func syncTest(c *Config, path string, mtime time.Time) error {
	t := c.testConfig()
	if t == nil || path == "" {
		return nil
	}
	r, err := upload(t, path, mtime)
	if err != nil {
		return err
	}
	if r.Ignored == "" {
		logf("Test bot: uploaded %d events and %d guild rosters (%d changed).", r.Events, r.Rosters, r.Changed)
	}
	return nil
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
	if p, _ := newest(files); p != "" {
		setState(func(s *statusInfo) { s.Watching = shortPath(p) })
	}
	var sent, testSent, testRetry time.Time
	lastScan := time.Now()
	var lastInbox time.Time
	for {
		if time.Since(lastScan) > 5*time.Minute { // pick up new accounts or installs
			files, lastScan = c.files(), time.Now()
		}
		// keep Discord sign-ups ready for the next login or reload
		if time.Since(lastInbox) > 2*time.Minute {
			lastInbox = time.Now()
			if _, err := writeInbox(c, files); err != nil {
				logf("Couldn't fetch Discord sign-ups: %v (will retry)", err)
			}
		}
		path, mtime := newest(files)
		if path != "" && mtime.After(testSent) && time.Since(mtime) > 3*time.Second && time.Now().After(testRetry) {
			if err := syncTest(c, path, mtime); err != nil {
				logf("Test bot: upload failed: %v (will retry)", err)
				testRetry = time.Now().Add(5 * time.Minute)
			} else {
				testSent = mtime
			}
		}
		// wait until the game has finished writing
		if path != "" && mtime.After(sent) && time.Since(mtime) > 3*time.Second {
			if _, err := syncNow(c); err != nil {
				logf("Upload failed: %v (will retry)", err)
				setState(func(s *statusInfo) { s.LastError = err.Error() })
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

// serverURL tidies an address someone typed and checks that it answers.
func serverURL(server string) (string, error) {
	if !strings.HasPrefix(server, "http") {
		server = "https://" + server
	}
	server = strings.TrimRight(server, "/")
	if err := checkServer(server); err != nil {
		return "", fmt.Errorf("can't reach %s: %w", server, err)
	}
	return server, nil
}

// setTestServer adds, replaces or ("off") removes the test bot.
func setTestServer(c *Config, server, token string) error {
	if server == "off" {
		c.TestServer, c.TestToken = "", ""
		return c.save()
	}
	server, err := serverURL(server)
	if err != nil {
		return err
	}
	if server == c.Server {
		return errors.New("that's the server this Scribe already uses; point it at the live one first (ruin-scribe setup URL TOKEN)")
	}
	c.TestServer, c.TestToken = server, token
	return c.save()
}

// restartIfRunning: the hidden Scribe reads its settings when it starts.
func restartIfRunning() {
	if runningStatus() == nil {
		return
	}
	if err := install(); err != nil {
		fail(err)
	}
	fmt.Println("Restarted the hidden Scribe with the new settings.")
}

func setup(c *Config, server, token string) error {
	server, err := serverURL(server)
	if err != nil {
		return err
	}
	if server == c.TestServer { // it can't be both
		c.TestServer, c.TestToken = "", ""
	}
	c.Server, c.Token = server, token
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
	pause()
	os.Exit(1)
}

func main() {
	if !(len(os.Args) > 2 && os.Args[1] == "run" && os.Args[2] == "--background") {
		ensureConsole()
	}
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
		restartIfRunning()
	case "test-server":
		off := len(os.Args) == 3 && os.Args[2] == "off"
		if !off && len(os.Args) != 4 {
			fail(errors.New("usage: ruin-scribe test-server <server URL> <token>, or test-server off"))
		}
		token := ""
		if !off {
			token = os.Args[3]
		}
		if err := setTestServer(c, os.Args[2], token); err != nil {
			fail(err)
		}
		if off {
			fmt.Println("Saved. Uploads go to " + c.Server + " only.")
		} else {
			fmt.Println("Saved. Uploads go to " + c.Server + " and to the test bot at " + c.TestServer + ".")
		}
		restartIfRunning()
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
		path, mtime := newest(c.files())
		if err := syncTest(c, path, mtime); err != nil {
			fmt.Println("Test bot:", err)
		}
	case "status":
		fmt.Printf("RUIN Scribe %s\nConfig: %s\nServer: %s\n", version, configPath(), c.Server)
		if c.TestServer != "" {
			fmt.Printf("Test bot: %s\n", c.TestServer)
		}
		if st := runningStatus(); st != nil {
			fmt.Printf("Running in the background (version %s, since %s). Last upload: %s.\n", st.Version, st.Started, orNever(st.LastUpload))
			if st.LastError != "" {
				fmt.Println("Last problem: " + st.LastError)
			}
		} else {
			fmt.Println("Not running in the background.")
		}
		for _, f := range c.files() {
			st, _ := os.Stat(f)
			fmt.Printf("  %s (saved %s)\n", f, st.ModTime().Format("Jan 2 15:04"))
		}
	case "version", "--version":
		fmt.Println(version)
	case "install":
		if c.Server == "" || c.Token == "" {
			fail(errors.New("run setup first"))
		}
		if err := install(); err != nil {
			fail(err)
		}
		fmt.Printf("RUIN Scribe now runs hidden and %s.\n", autostartName())
	case "uninstall":
		if err := uninstall(); err != nil {
			fail(err)
		}
		if len(os.Args) > 2 && os.Args[2] == "--all" {
			removeFiles(true)
		} else {
			removeFiles(false)
			fmt.Println("Its settings, token and log are still in " + filepath.Dir(configPath()) + " (ruin-scribe uninstall --all deletes them too).")
		}
	case "run":
		if len(os.Args) > 2 && os.Args[2] == "--background" {
			runBackground(c)
			return
		}
		if c.Server == "" || c.Token == "" {
			firstSetup(c)
		}
		l, ok := claimInstance()
		if !ok {
			fail(errors.New("RUIN Scribe is already running in the background (ruin-scribe status shows it)"))
		}
		serveControl(l)
		watch(c)
	case "":
		interactive(c)
	default:
		fail(fmt.Errorf("unknown command %q (setup, test-server, add-path, once, status, run)", cmd))
	}
}

func orNever(s string) string {
	if s == "" {
		return "none yet"
	}
	return s
}

// pause keeps a window that Windows opened for the Scribe from vanishing.
func pause() {
	if runtime.GOOS == "windows" {
		fmt.Println("Press Enter to close.")
		bufio.NewReader(os.Stdin).ReadString('\n')
	}
}

func firstSetup(c *Config) {
	in := bufio.NewReader(os.Stdin)
	fmt.Println("RUIN Scribe first-time setup. Your RUIN admin gives you both of these.")
	if err := setup(c, prompt(in, "Server address: "), prompt(in, "Scribe token: ")); err != nil {
		fail(err)
	}
}

// interactive is a double-click: set up if needed, then run hidden from now on.
func interactive(c *Config) {
	if c.Server == "" || c.Token == "" {
		firstSetup(c)
	}
	if st := runningStatus(); st != nil {
		fmt.Printf("RUIN Scribe is running in the background (version %s). Last upload: %s.\n", st.Version, orNever(st.LastUpload))
		if st.LastError != "" {
			fmt.Println("Last problem: " + st.LastError)
		}
		if st.Version != version {
			fmt.Printf("Updating it to %s...\n", version)
			if err := install(); err != nil {
				fail(err)
			}
			fmt.Println("Updated.")
		}
		fmt.Println("Nothing else to do.")
		in := bufio.NewReader(os.Stdin)
		if isUninstall(prompt(in, "Press Enter to close, or type uninstall and press Enter to remove RUIN Scribe from this PC: ")) {
			uninstallHere(in)
		}
		return
	}
	in := bufio.NewReader(os.Stdin)
	answer := strings.ToLower(prompt(in, fmt.Sprintf("Run RUIN Scribe hidden from now on? It %s and needs nothing from you.\n[Y/n, or type uninstall to remove it from this PC] ", autostartName())))
	if isUninstall(answer) {
		uninstallHere(in)
		return
	}
	if answer == "" || strings.HasPrefix(answer, "y") {
		if err := install(); err != nil {
			fail(err)
		}
		fmt.Printf("Done. RUIN Scribe runs hidden and %s. Its log: %s\n", autostartName(), logPath())
		pause()
		return
	}
	l, ok := claimInstance()
	if !ok {
		fail(errors.New("RUIN Scribe is already running"))
	}
	serveControl(l)
	watch(c)
}

func isUninstall(s string) bool { return strings.EqualFold(strings.TrimSpace(s), "uninstall") }

// uninstallHere: "uninstall" typed in the window a double-click opened.
func uninstallHere(in *bufio.Reader) {
	if err := uninstall(); err != nil {
		fail(err)
	}
	all := strings.ToLower(prompt(in, "Also delete its settings (server address and token) and log? Say no to keep them for a reinstall. [y/N] "))
	removeFiles(strings.HasPrefix(all, "y"))
	fmt.Println("Done.")
	pause()
}

// removeFiles deletes the copies the Scribe installed and, with settings,
// its config (server address and token) and log. The program running right
// now can't delete itself on Windows, so if it's one of them it says so.
func removeFiles(settings bool) {
	self, _ := os.Executable()
	files, dir := programFiles()
	for _, f := range files {
		if samePath(self, f) {
			fmt.Println("Delete " + f + " after closing this window (a program can't delete itself while it runs).")
			continue
		}
		// Windows can hold a program's file for a moment after it stops
		var err error
		for i := 0; i < 20; i++ {
			if err = os.Remove(f); err == nil || os.IsNotExist(err) {
				err = nil
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
		if err != nil {
			fmt.Println("Couldn't delete " + f + ": " + err.Error())
		}
	}
	if dir != "" {
		_ = os.Remove(dir) // only once empty
	}
	if settings {
		cfg := filepath.Dir(configPath())
		if err := os.RemoveAll(cfg); err != nil {
			fmt.Println("Couldn't delete " + cfg + ": " + err.Error())
		} else {
			fmt.Println("Deleted its settings, token and log (" + cfg + ").")
		}
	}
}

func runBackground(c *Config) {
	useLogFile()
	l, ok := claimInstance()
	if !ok {
		return // already running
	}
	serveControl(l)
	if c.Server == "" || c.Token == "" {
		logf("Not set up yet: run ruin-scribe once to enter the server and token.")
		select {}
	}
	watch(c)
}
