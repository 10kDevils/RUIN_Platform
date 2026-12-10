package main

import (
	"os"
	"path/filepath"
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
