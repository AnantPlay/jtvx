package web

import "embed"

//go:embed static/*
var staticFiles embed.FS

func GetStaticFiles() embed.FS {
	return staticFiles
}
