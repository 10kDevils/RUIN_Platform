package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A stand-in bot that counts what it gets; status is what /ingest answers.
type fakeBot struct {
	*httptest.Server
	ingests, inboxes int
	auth             string
	status           int
}

func newFakeBot(t *testing.T) *fakeBot {
	b := &fakeBot{status: 200}
	b.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ingest":
			b.ingests++
			b.auth = r.Header.Get("Authorization")
			w.WriteHeader(b.status)
			_, _ = w.Write([]byte(`{"ok":true,"events":1}`))
		case "/discord-signups":
			b.inboxes++
			_, _ = w.Write([]byte(`{"s":[]}`))
		default:
			_, _ = w.Write([]byte(`{"ok":true}`))
		}
	}))
	t.Cleanup(b.Close)
	return b
}

func TestTestServer(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, "cfg"))
	wow := filepath.Join(home, "wow", "_forever_")
	sv := filepath.Join(wow, "WTF", "Account", "A", "SavedVariables")
	muster := filepath.Join(wow, "Interface", "AddOns", "RUIN_Muster")
	for _, d := range []string{sv, muster} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	saved := filepath.Join(sv, svName)
	if err := os.WriteFile(saved, []byte(`RUIN_MusterDB = { ["events"] = {} }`), 0o644); err != nil {
		t.Fatal(err)
	}
	live, test := newFakeBot(t), newFakeBot(t)
	c := &Config{Paths: []string{wow}}

	// a Scribe set up for the test bot before the live one existed moves over
	if err := setup(c, test.URL, "t1"); err != nil {
		t.Fatal(err)
	}
	if err := setTestServer(c, test.URL, "t1"); err == nil {
		t.Error("the main server was accepted as the test bot too")
	}
	if err := setup(c, live.URL+"/", "l1"); err != nil {
		t.Fatal(err)
	}
	if err := setTestServer(c, test.URL, "t1"); err != nil {
		t.Fatal(err)
	}
	c, err := loadConfig()
	if err != nil || c.Server != live.URL || c.Token != "l1" || c.TestServer != test.URL || c.TestToken != "t1" || len(c.Paths) != 1 {
		t.Fatalf("saved settings: %+v %v", c, err)
	}

	// both get the upload, each with its own token
	if _, err := syncNow(c); err != nil {
		t.Fatal(err)
	}
	if err := syncTest(c, saved, time.Now()); err != nil {
		t.Fatal(err)
	}
	if live.ingests != 1 || test.ingests != 1 || live.auth != "Bearer l1" || test.auth != "Bearer t1" {
		t.Errorf("uploads: live %d %q, test %d %q", live.ingests, live.auth, test.ingests, test.auth)
	}
	// only the live bot's sign-ups and events go into the game
	if _, err := writeInbox(c, c.files()); err != nil {
		t.Fatal(err)
	}
	if live.inboxes != 1 || test.inboxes != 0 {
		t.Errorf("inbox fetched from live %d times, test %d times", live.inboxes, test.inboxes)
	}
	// a broken test bot doesn't show as a problem with the live one
	test.status = 500
	if err := syncTest(c, saved, time.Now()); err == nil {
		t.Error("a failed test upload should say so")
	}
	if _, err := syncNow(c); err != nil || state.LastError != "" {
		t.Errorf("live upload: %v, last error %q", err, state.LastError)
	}

	if err := setTestServer(c, "off", ""); err != nil {
		t.Fatal(err)
	}
	if c, _ = loadConfig(); c.testConfig() != nil {
		t.Error("test-server off left it on")
	}
	if err := syncTest(c, saved, time.Now()); err != nil || test.ingests != 2 {
		t.Errorf("after off: %v, %d uploads", err, test.ingests)
	}
}
