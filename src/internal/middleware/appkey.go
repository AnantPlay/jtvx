package middleware

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"

	"github.com/gofiber/fiber/v2"
)

const appKeyCookie = "jtvx"

// AppKey lets only the app that started the server use it. Every app on the TV can reach
// 127.0.0.1, and this server acts with the user's Jio login, so each request must carry the
// random key the app passed in at launch. An empty key (started by hand) turns the check off.
func AppKey(key string) fiber.Handler {
	sum := sha256.Sum256([]byte(key))
	proof := hex.EncodeToString(sum[:])
	return func(c *fiber.Ctx) error {
		if key == "" {
			return c.Next()
		}
		// The app asks for this before it sends the key: another program on this port cannot answer it.
		if c.Path() == "/api/proof" {
			return c.SendString(proof)
		}
		if subtle.ConstantTimeCompare([]byte(c.Cookies(appKeyCookie)), []byte(key)) != 1 {
			return c.SendStatus(fiber.StatusForbidden)
		}
		// Proxy routes forward the request's cookies: the key must not leave the device.
		c.Request().Header.DelCookie(appKeyCookie)
		return c.Next()
	}
}
