package middleware

import (
	"io"
	"net/http/httptest"
	"testing"

	"github.com/gofiber/fiber/v2"
)

func TestAppKey(t *testing.T) {
	get := func(key, path, cookie string) (int, string) {
		app := fiber.New()
		app.Use(AppKey(key))
		app.Get("/logout", func(c *fiber.Ctx) error { return c.SendString("cookies:" + c.Get("Cookie")) })
		req := httptest.NewRequest("GET", path, nil)
		if cookie != "" {
			req.Header.Set("Cookie", cookie)
		}
		resp, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(body)
	}
	for _, cookie := range []string{"", "jtvx=", "jtvx=wrong", "other=k3y"} {
		if code, _ := get("k3y", "/logout", cookie); code != fiber.StatusForbidden {
			t.Errorf("cookie %q: got %d, want 403", cookie, code)
		}
	}
	if code, body := get("k3y", "/logout", "jtvx=k3y; a=b"); code != 200 || body != "cookies:a=b" {
		t.Errorf("right key: got %d %q, want 200 and the key stripped", code, body)
	}
	if code, body := get("k3y", "/api/proof", ""); code != 200 || len(body) != 64 {
		t.Errorf("proof: got %d %q", code, body)
	}
	if code, _ := get("", "/logout", ""); code != 200 {
		t.Errorf("no key set: got %d, want 200", code)
	}
}
