package store

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/jiotv-go/jiotv_go/v3/internal/config"
)

func TestDamagedStoreStillWorks(t *testing.T) {
	old := config.Cfg.PathPrefix
	defer func() { config.Cfg.PathPrefix = old }()
	for name, content := range map[string]string{"empty": "", "cut off": "[data]\n  accessToken = \"abc"} {
		config.Cfg.PathPrefix = t.TempDir()
		if err := os.WriteFile(filepath.Join(config.Cfg.PathPrefix, "store_v4.toml"), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if err := Init(); err != nil {
			t.Fatalf("%s: Init: %v", name, err)
		}
		if err := Set("deviceId", "x"); err != nil {
			t.Fatalf("%s: Set: %v", name, err)
		}
		if err := Init(); err != nil {
			t.Fatalf("%s: reload: %v", name, err)
		}
		if v, _ := Get("deviceId"); v != "x" {
			t.Fatalf("%s: value lost, got %q", name, v)
		}
	}
}
