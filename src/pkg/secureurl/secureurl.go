package secureurl

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/url"

	"github.com/jiotv-go/jiotv_go/v3/internal/config"
	"github.com/jiotv-go/jiotv_go/v3/pkg/utils"
)

var (
	key                  []byte
	disableUrlEncryption bool
)

func generateKey() []byte {
	key := make([]byte, 32) // 32 bytes for AES-256
	_, err := rand.Read(key)
	if err != nil {
		utils.Log.Panicln("Error generating random key: ", err)
	}
	return key
}

func newGCM() (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// seal returns nonce + ciphertext + tag. The tag matters: these URLs are fetched with the
// user's Jio tokens attached, so nobody but this server may be able to make or alter one.
func seal(nonce []byte, inputURL string) (string, error) {
	gcm, err := newGCM()
	if err != nil {
		return "", err
	}
	nonce = nonce[:gcm.NonceSize():gcm.NonceSize()]
	return base64.URLEncoding.EncodeToString(gcm.Seal(nonce, nonce, []byte(inputURL), nil)), nil
}

func EncryptURL(inputURL string) (string, error) {
	if disableUrlEncryption {
		return url.QueryEscape(inputURL), nil
	}
	nonce := make([]byte, 12)
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	return seal(nonce, inputURL)
}

// EncryptURLDeterministic encrypts inputURL like EncryptURL but without the
// random IV: the same input always produces the same ciphertext. The
// /render.dash host/path/hdnea components use this so segment URLs stay
// byte-identical across live manifest refreshes. (Shaka treats a changed
// segment URL as a new segment and re-downloads it, which multiplied the
// requests needed before playback could start.) DecryptURL reads both forms
// unchanged because the nonce is stored in front.
func EncryptURLDeterministic(inputURL string) (string, error) {
	if disableUrlEncryption {
		return url.QueryEscape(inputURL), nil
	}
	// The nonce is a keyed hash of the input: it only repeats for the same input.
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(inputURL))
	return seal(mac.Sum(nil), inputURL)
}

func DecryptURL(encryptedURL string) (string, error) {
	if disableUrlEncryption {
		return url.QueryUnescape(encryptedURL)
	}
	sealed, err := base64.URLEncoding.DecodeString(encryptedURL)
	if err != nil {
		return "", err
	}
	gcm, err := newGCM()
	if err != nil {
		return "", err
	}
	if len(sealed) < gcm.NonceSize() {
		return "", errors.New("ciphertext too short")
	}
	plain, err := gcm.Open(nil, sealed[:gcm.NonceSize()], sealed[gcm.NonceSize():], nil)
	return string(plain), err
}

func Init() {
	disableUrlEncryption = config.Cfg.DisableURLEncryption
	if disableUrlEncryption {
		fmt.Println("Warning! URL encryption is disabled. Anyone can pass modified URLs to your server.")
		return
	}
	key = generateKey()
}
