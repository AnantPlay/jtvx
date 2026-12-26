package main

import (
	"context"
	"io"
	"net"
	"os"
	"runtime/debug"
	"strings"
	"sync/atomic"
	"time"
)

func init() {
	// The Android app starts this server with a key and holds its stdin open. When the app dies, so does the server.
	if os.Getenv("JTVX_KEY") != "" {
		go func() {
			_, _ = io.Copy(io.Discard, os.Stdin)
			os.Exit(0)
		}()
	}

	debug.SetGCPercent(50)
	debug.SetMemoryLimit(64 << 20)

	// Android CA certificates (Android 14+ uses apex conscrypt; older uses /system/etc/security/cacerts)
	if os.Getenv("SSL_CERT_DIR") == "" {
		var dirs []string
		for _, d := range []string{"/apex/com.android.conscrypt/cacerts", "/system/etc/security/cacerts"} {
			if st, err := os.Stat(d); err == nil && st.IsDir() {
				dirs = append(dirs, d)
			}
		}
		if len(dirs) > 0 {
			_ = os.Setenv("SSL_CERT_DIR", strings.Join(dirs, ":"))
		}
	}

	// Android DNS resolver (uses JTVZ_DNS from MainActivity + public fallbacks)
	var servers []string
	if raw := strings.TrimSpace(os.Getenv("JTVZ_DNS")); raw != "" {
		for _, part := range strings.Split(raw, ",") {
			ip := strings.TrimSpace(part)
			if ip == "" {
				continue
			}
			if !strings.Contains(ip, ":") {
				ip += ":53"
			}
			servers = append(servers, ip)
		}
	}
	servers = append(servers, "8.8.8.8:53", "1.1.1.1:53", "8.8.4.4:53")

	net.DefaultResolver = newResolver(servers)
}

// newResolver asks one server at a time and moves to the next when it does not answer.
// Dialling UDP always succeeds, so a dead server only shows up as a failed read.
func newResolver(servers []string) *net.Resolver {
	var current atomic.Uint32
	return &net.Resolver{
		PreferGo: true,
		Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
			i := current.Load()
			d := net.Dialer{Timeout: 3 * time.Second}
			conn, err := d.DialContext(ctx, network, servers[int(i)%len(servers)])
			if err != nil {
				current.CompareAndSwap(i, i+1)
				return nil, err
			}
			if udp, ok := conn.(*net.UDPConn); ok {
				_ = udp.SetReadDeadline(time.Now().Add(dnsTimeout))
				return &dnsConn{UDPConn: udp, failed: func() { current.CompareAndSwap(i, i+1) }}, nil
			}
			return conn, nil
		},
	}
}

const dnsTimeout = 2 * time.Second

type dnsConn struct {
	*net.UDPConn
	failed func()
}

func (c *dnsConn) Read(b []byte) (int, error) {
	n, err := c.UDPConn.Read(b)
	if err != nil {
		c.failed()
	}
	return n, err
}

// SetDeadline keeps our shorter limit; the resolver would wait 5 seconds for each server.
func (c *dnsConn) SetDeadline(t time.Time) error {
	if limit := time.Now().Add(dnsTimeout); t.After(limit) {
		t = limit
	}
	return c.UDPConn.SetDeadline(t)
}
