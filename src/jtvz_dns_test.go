package main

import (
	"context"
	"net"
	"testing"
	"time"

	"golang.org/x/net/dns/dnsmessage"
)

func TestResolverSkipsDeadServer(t *testing.T) {
	listen := func() net.PacketConn {
		c, err := net.ListenPacket("udp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Close() })
		return c
	}
	dead, good := listen(), listen()
	go func() {
		b := make([]byte, 1500)
		for {
			n, from, err := good.ReadFrom(b)
			if err != nil {
				return
			}
			var m dnsmessage.Message
			if m.Unpack(b[:n]) != nil {
				continue
			}
			m.Response, m.Additionals = true, nil
			if q := m.Questions[0]; q.Type == dnsmessage.TypeA {
				m.Answers = []dnsmessage.Resource{{
					Header: dnsmessage.ResourceHeader{Name: q.Name, Type: q.Type, Class: q.Class, TTL: 60},
					Body:   &dnsmessage.AResource{A: [4]byte{10, 1, 2, 3}},
				}}
			}
			out, _ := m.Pack()
			_, _ = good.WriteTo(out, from)
		}
	}()
	r := newResolver([]string{dead.LocalAddr().String(), good.LocalAddr().String()})
	for i, limit := range []time.Duration{8 * time.Second, time.Second} { // the second lookup already knows the good server
		ctx, cancel := context.WithTimeout(context.Background(), limit)
		ips, err := r.LookupHost(ctx, "tv.example.com.")
		cancel()
		if err != nil || len(ips) != 1 || ips[0] != "10.1.2.3" {
			t.Fatalf("lookup %d: got %v, %v", i, ips, err)
		}
	}
}
