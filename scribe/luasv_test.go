package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const sample = `
RUIN_MusterDB = {
	["events"] = {
		["a1b2c612345"] = {
			["title"] = "Molten Core \"Thursday\"",
			["kind"] = "Raid",
			["at"] = 1765422000,
			["t"] = 1765300000,
			["by"] = "Tyler-WoWForever",
			["need"] = {
				2, -- [1]
				5, -- [2]
				13, -- [3]
			},
			["signups"] = {
				["Player-1234-00ABCDEF"] = {
					["n"] = "Tyler-WoWForever",
					["c"] = "PRIEST",
					["role"] = "H",
					["t"] = 1765300100,
					["sr"] = "|cffa335ee|Hitem:16922::::::::60:::::::|h[Leggings of Transcendence]|h|r",
				},
			},
			["id"] = "a1b2c612345",
			["desc"] = "Bring fire resist\\nand pots",
		},
		["practice1"] = {
			["id"] = "practice1", ["title"] = "x", ["at"] = 1, ["practice"] = true,
		},
	},
	["pins"] = true,
	["ratio"] = -0.5,
	["weird"] = -nan(ind),
}
RUIN_Other = nil
`

func TestParse(t *testing.T) {
	vars, err := ParseSavedVariables([]byte(sample))
	if err != nil {
		t.Fatal(err)
	}
	db := vars["RUIN_MusterDB"].(map[string]any)
	ev := db["events"].(map[string]any)["a1b2c612345"].(map[string]any)
	if ev["title"] != `Molten Core "Thursday"` || ev["at"] != float64(1765422000) {
		t.Fatalf("bad event %v", ev)
	}
	need := ev["need"].([]any)
	if len(need) != 3 || need[2] != float64(13) {
		t.Fatalf("bad need %v", need)
	}
	if db["ratio"] != -0.5 {
		t.Fatalf("bad ratio %v", db["ratio"])
	}
}

func TestReadEventsSkipsPractice(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, svName)
	os.WriteFile(p, []byte(sample), 0o644)
	evs, err := readEvents(p)
	if err != nil {
		t.Fatal(err)
	}
	if len(evs) != 1 {
		t.Fatalf("want 1 event, got %d", len(evs))
	}
}

func TestFindsFiles(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "_forever_", "WTF", "Account", "TYLER", "SavedVariables")
	os.MkdirAll(p, 0o755)
	os.WriteFile(filepath.Join(p, svName), []byte(sample), 0o644)
	if got := savedFilesUnder(dir); len(got) != 1 {
		t.Fatalf("found %v", got)
	}
	if got := shortPath(filepath.Join(p, svName)); got != "_forever_ account TYLER" {
		t.Fatalf("shortPath %q", got)
	}
}

func TestMarkWindowlessOnRealBuild(t *testing.T) {
	exe := os.Getenv("RUIN_WINDOWS_EXE")
	if exe == "" {
		t.Skip("set RUIN_WINDOWS_EXE to a Windows build")
	}
	raw, err := os.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	pe := int(raw[0x3c]) | int(raw[0x3d])<<8
	if raw[pe+24+68] != 3 {
		t.Fatalf("build should be a console program, got subsystem %d", raw[pe+24+68])
	}
	if err := markWindowless(raw); err != nil {
		t.Fatal(err)
	}
	if raw[pe+24+68] != 2 {
		t.Fatalf("subsystem now %d", raw[pe+24+68])
	}
	if markWindowless([]byte("not a program at all, just some text here to be long enough......")) == nil {
		t.Fatal("accepted a non-program")
	}
}

func TestReadRosters(t *testing.T) {
	sample := "testdata/RUIN_Core.lua" // made by the RUIN suite's test game (tests/run_roster.lua)
	rs, err := readRosters(sample)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]guildRoster{}
	for _, r := range rs {
		got[r.Guild] = r
	}
	own, other := got["Ashen Order"], got["Briar Fang"]
	if len(own.Members) != 2 || len(other.Members) != 2 || own.T == 0 || other.T == 0 {
		t.Fatalf("rosters: %+v", rs)
	}
	found := false
	for _, m := range own.Members {
		if m.Name == "Olga Oak" && m.Class == "WARRIOR" && m.Level == 42 && m.GUID == "Player-1-00000005" {
			found = true
		}
	}
	for _, m := range other.Members {
		if m.GUID == "" {
			t.Fatalf("another guild's member without an ID: %+v", m)
		}
	}
	if !found {
		t.Fatalf("own guild members: %+v", own.Members)
	}
	if missing, _ := readRosters("/nonexistent/RUIN_Core.lua"); missing != nil {
		t.Fatal("a missing file should mean no rosters")
	}
}

func TestInboxLua(t *testing.T) {
	d := &inboxData{S: []inboxEntry{
		{E: "ev1", G: "Player-1-0001", N: `Æther "Q" Bob`, C: "PRIEST", Gu: "RUIN", R: "H", T: 1797200000},
		{E: "ev1", G: "Player-1-0002", N: "Line\nBreak", C: "", Gu: "", R: "X", T: 1797200001},
	}, Ev: []inboxEvent{
		{ID: "D0123456789abcde", Title: `Molten "Core"`, Kind: "Raid", At: 1797300000, By: "Kaelen Dawnstrider", BG: "Player-9-0000BBBB", Gu: "RUINOUS", T: 1797200100, Desc: "Bring fire resist", Size: 40},
	}, Del: []inboxDelete{
		{E: "game3", G: "Player-9-0000BBBB", N: "Kaelen Dawnstrider", T: 1797200200},
	}}
	out := string(inboxLua(d))
	if !strings.Contains(out, `n = "Æther \"Q\" Bob"`) || !strings.Contains(out, `n = "Line\nBreak"`) || !strings.Contains(out, `r = "X"`) {
		t.Fatal(out)
	}
	if p := os.Getenv("RUIN_INBOX_OUT"); p != "" {
		if err := os.WriteFile(p, []byte(out), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	vars, err := ParseSavedVariables([]byte(strings.SplitN(out, "\n", 3)[2]))
	if err != nil {
		t.Fatal(err)
	}
	s := vars["RUIN_DiscordInbox"].(map[string]any)["s"].([]any)
	if len(s) != 2 || s[0].(map[string]any)["n"] != `Æther "Q" Bob` {
		t.Fatalf("%v", s)
	}
	ev := vars["RUIN_DiscordInbox"].(map[string]any)["ev"].([]any)
	e := ev[0].(map[string]any)
	if len(ev) != 1 || e["title"] != `Molten "Core"` || e["by"] != "Kaelen Dawnstrider" || e["size"] != float64(40) || e["at"] != float64(1797300000) {
		t.Fatalf("%v", ev)
	}
	del := vars["RUIN_DiscordInbox"].(map[string]any)["del"].([]any)
	if len(del) != 1 || del[0].(map[string]any)["e"] != "game3" || del[0].(map[string]any)["g"] != "Player-9-0000BBBB" || del[0].(map[string]any)["n"] != "Kaelen Dawnstrider" {
		t.Fatalf("%v", del)
	}
}

func TestReadSeen(t *testing.T) {
	p := filepath.Join(t.TempDir(), "RUIN_Muster.lua")
	os.WriteFile(p, []byte(`RUIN_MusterDB = { ["events"] = {}, ["discordSeen"] = { ["D0123456789abcde"] = 1797200100, ["Dfedcba987654321"] = 1797200200 } }`), 0o644)
	got := readSeen(p)
	if len(got) != 2 || got[0] != "D0123456789abcde" {
		t.Fatalf("%v", got)
	}
	if readSeen(filepath.Join(t.TempDir(), "missing.lua")) != nil {
		t.Fatal("a missing file reads as nothing")
	}
}

func TestMusterFolders(t *testing.T) {
	dir := t.TempDir()
	sv := filepath.Join(dir, "_forever_", "WTF", "Account", "ACC", "SavedVariables")
	addon := filepath.Join(dir, "_forever_", "Interface", "AddOns", "RUIN_Muster")
	os.MkdirAll(sv, 0o755)
	os.MkdirAll(addon, 0o755)
	got := musterFolders([]string{filepath.Join(sv, svName)})
	if len(got) != 1 || got[0] != addon {
		t.Fatalf("%v", got)
	}
}
