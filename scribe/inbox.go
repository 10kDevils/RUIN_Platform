package main

// Discord into the game. RUIN Herald keeps the sign-ups made with its buttons
// and the events made with /event create; the Scribe fetches them every
// couple of minutes and writes them into RUIN Muster's DiscordInbox.lua,
// which the game reads at login and on a reload, along with the events
// their creators deleted with /event delete. Link claims (/event link CODE)
// and which Discord events Muster has taken in (discordSeen) go the other
// way, with uploads.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

const inboxFile = "DiscordInbox.lua"

type inboxEntry struct {
	E  string `json:"e"`
	G  string `json:"g"`
	N  string `json:"n"`
	C  string `json:"c"`
	Gu string `json:"gu"`
	R  string `json:"r"`
	T  int64  `json:"t"`
}

// An event made in Discord, for RUIN Muster to add.
type inboxEvent struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Kind  string `json:"kind"`
	At    int64  `json:"at"`
	By    string `json:"by"`
	BG    string `json:"bg"`
	Gu    string `json:"gu"`
	T     int64  `json:"t"`
	Desc  string `json:"desc"`
	Size  int    `json:"size"`
}

// An event its creator deleted in Discord (/event delete), for RUIN Muster
// to delete in game: e = the event, g and n = the creator's character.
type inboxDelete struct {
	E string `json:"e"`
	G string `json:"g"`
	N string `json:"n"`
	T int64  `json:"t"`
}

type inboxData struct {
	T   int64         `json:"t"`
	S   []inboxEntry  `json:"s"`
	Ev  []inboxEvent  `json:"ev"`
	Del []inboxDelete `json:"del"`
}

// Discord-made events RUIN Muster has added (RUIN_MusterDB.discordSeen), so
// RUIN Herald knows the game has them: from then on, an upload without one
// means it was deleted in game.
func readSeen(path string) []string {
	src, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	vars, err := ParseSavedVariables(src)
	if err != nil {
		return nil
	}
	db, _ := vars["RUIN_MusterDB"].(map[string]any)
	seen, _ := db["discordSeen"].(map[string]any)
	out := make([]string, 0, len(seen))
	for id := range seen {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// Link claims saved by RUIN Muster (RUIN_MusterDB.linkClaims), for RUIN Herald.
func readLinks(path string) []map[string]any {
	src, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	vars, err := ParseSavedVariables(src)
	if err != nil {
		return nil
	}
	db, _ := vars["RUIN_MusterDB"].(map[string]any)
	claims, _ := db["linkClaims"].(map[string]any)
	var out []map[string]any
	for code, v := range claims {
		c, _ := v.(map[string]any)
		if c == nil {
			continue
		}
		out = append(out, map[string]any{"c": code, "n": c["n"], "g": c["g"], "cl": c["c"], "gu": c["gu"], "t": c["t"]})
	}
	return out
}

func fetchInbox(c *Config) (*inboxData, error) {
	req, _ := http.NewRequest("GET", strings.TrimRight(c.Server, "/")+"/discord-signups", nil)
	req.Header.Set("Authorization", "Bearer "+c.Token)
	req.Header.Set("User-Agent", "ruin-scribe/"+version)
	res, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("server said %d", res.StatusCode)
	}
	var d inboxData
	if err := json.Unmarshal(raw, &d); err != nil {
		return nil, err
	}
	return &d, nil
}

// A Lua string literal: quotes, backslashes and control characters escaped;
// UTF-8 bytes kept as they are (Lua strings are bytes).
func luaString(s string) string {
	var b strings.Builder
	b.WriteByte('"')
	for i := 0; i < len(s); i++ {
		c := s[i]
		switch {
		case c == '"' || c == '\\':
			b.WriteByte('\\')
			b.WriteByte(c)
		case c == '\n':
			b.WriteString("\\n")
		case c < 32 || c == 127:
			b.WriteString("\\" + strconv.Itoa(int(c)))
		default:
			b.WriteByte(c)
		}
	}
	b.WriteByte('"')
	return b.String()
}

func inboxLua(d *inboxData) []byte {
	sort.Slice(d.S, func(i, j int) bool {
		if d.S[i].E != d.S[j].E {
			return d.S[i].E < d.S[j].E
		}
		return d.S[i].G < d.S[j].G
	})
	var b bytes.Buffer
	b.WriteString("-- Sign-ups, events and deletions from Discord, written by the RUIN Scribe. The game\n")
	b.WriteString("-- reads this at login and on a reload; RUIN Muster adds them. Safe to delete.\n")
	fmt.Fprintf(&b, "RUIN_DiscordInbox = {\n\tt = %d,\n\ts = {\n", d.T)
	for _, e := range d.S {
		fmt.Fprintf(&b, "\t\t{ e = %s, g = %s, n = %s, c = %s, gu = %s, r = %s, t = %d },\n",
			luaString(e.E), luaString(e.G), luaString(e.N), luaString(e.C), luaString(e.Gu), luaString(e.R), e.T)
	}
	b.WriteString("\t},\n\tev = {\n")
	sort.Slice(d.Ev, func(i, j int) bool { return d.Ev[i].ID < d.Ev[j].ID })
	for _, e := range d.Ev {
		fmt.Fprintf(&b, "\t\t{ id = %s, title = %s, kind = %s, at = %d, by = %s, bg = %s, gu = %s, t = %d, desc = %s, size = %d },\n",
			luaString(e.ID), luaString(e.Title), luaString(e.Kind), e.At, luaString(e.By), luaString(e.BG), luaString(e.Gu), e.T, luaString(e.Desc), e.Size)
	}
	b.WriteString("\t},\n\tdel = {\n")
	sort.Slice(d.Del, func(i, j int) bool { return d.Del[i].E < d.Del[j].E })
	for _, e := range d.Del {
		fmt.Fprintf(&b, "\t\t{ e = %s, g = %s, n = %s, t = %d },\n", luaString(e.E), luaString(e.G), luaString(e.N), e.T)
	}
	b.WriteString("\t},\n}\n")
	return b.Bytes()
}

// RUIN Muster's folder for each WoW install the Scribe watches.
func musterFolders(files []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, f := range files {
		// <flavor>/WTF/Account/<account>/SavedVariables/RUIN_Muster.lua
		flavor := filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(filepath.Dir(f)))))
		dir := filepath.Join(flavor, "Interface", "AddOns", "RUIN_Muster")
		if st, err := os.Stat(dir); err == nil && st.IsDir() && !seen[strings.ToLower(dir)] {
			seen[strings.ToLower(dir)] = true
			out = append(out, dir)
		}
	}
	return out
}

// writeInbox writes DiscordInbox.lua where it changed; returns how many sign-ups.
func writeInbox(c *Config, files []string) (int, error) {
	d, err := fetchInbox(c)
	if err != nil {
		return 0, err
	}
	d.T = 0 // keep the file unchanged when the sign-ups are
	body := inboxLua(d)
	for _, dir := range musterFolders(files) {
		p := filepath.Join(dir, inboxFile)
		if old, err := os.ReadFile(p); err == nil && bytes.Equal(old, body) {
			continue
		}
		tmp := p + ".new"
		if err := os.WriteFile(tmp, body, 0o644); err != nil {
			return 0, err
		}
		if err := os.Rename(tmp, p); err != nil {
			return 0, err
		}
		logf("Wrote %d Discord sign-up(s) and %d event(s) for RUIN Muster (%s).", len(d.S), len(d.Ev), shortPath(p))
	}
	return len(d.S), nil
}
