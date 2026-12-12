package main

import (
	"flag"
	"log"

	"chat-server-go/internal/server"
)

func main() {
	resetIdentity := flag.Bool("reset-identity", false, "also regenerate server signing identities")
	flag.Parse()
	if flag.NArg() != 0 {
		log.Fatal("unexpected reset arguments")
	}
	if err := server.ResetServerState(server.ResolveServerDataDir(), *resetIdentity); err != nil {
		log.Fatalf("fresh server reset failed: %v", err)
	}
}
