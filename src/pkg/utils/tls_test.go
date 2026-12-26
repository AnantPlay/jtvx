package utils

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestClientsRejectUntrustedCertificates(t *testing.T) {
	srv := httptest.NewTLSServer(http.NotFoundHandler())
	defer srv.Close()
	if code, _, err := GetRequestClient().Get(nil, srv.URL); err == nil {
		t.Errorf("fasthttp client accepted a self-signed certificate (status %d)", code)
	}
	if _, err := http.Get(srv.URL); err == nil {
		t.Error("net/http accepted a self-signed certificate")
	}
}
