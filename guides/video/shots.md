# Nostr Agent Interface shot list

24 fps (2,592 frames, 108 seconds). Ranges include the start frame and exclude the end frame. Source keys refer to [the live captured evidence](../fixtures/proof.json).

| Frames | Chapter | Action | Source |
| --- | --- | --- | --- |
| 0–144 | Discover the 48-tool catalog | Map the 48-tool surface | diag-discover |
| 144–288 | Discover the 48-tool catalog | List every tool as JSON | list-tools |
| 288–432 | Discover the 48-tool catalog | Inspect required options | schema-help |
| 432–576 | Generate keys & convert NIP-19 safely | Keep nsec inside the boundary | diag-keys |
| 576–720 | Generate keys & convert NIP-19 safely | Create an ephemeral keypair | keypair-safe |
| 720–864 | Generate keys & convert NIP-19 safely | Encode an nprofile pointer | nip19-nprofile |
| 864–1008 | Publish a signed profile & note | Trace the NIP-01 signing flow | diag-publish |
| 1008–1152 | Publish a signed profile & note | Publish kind-0 metadata | publish-profile |
| 1152–1296 | Publish a signed profile & note | Post a signed kind-1 note | publish-note |
| 1296–1440 | Query events & profiles back | Follow the REQ and EOSE cycle | diag-query |
| 1440–1584 | Query events & profiles back | Fetch the profile by npub | query-profile |
| 1584–1728 | Query events & profiles back | Filter kind-1 notes | query-events |
| 1728–1872 | Encrypt with NIP-44 & catch silent failures | Verify encryption & failure guards | diag-encrypt |
| 1872–2016 | Encrypt with NIP-44 & catch silent failures | Run a NIP-44 roundtrip | nip44-roundtrip |
| 2016–2160 | Encrypt with NIP-44 & catch silent failures | Catch a silent isError=false failure | silent-failure |
| 2160–2304 | Call tools via flags, stdin & MCP | Compare all three transports | diag-transports |
| 2304–2448 | Call tools via flags, stdin & MCP | Match flags and piped stdin | transport-cli |
| 2448–2592 | Call tools via flags, stdin & MCP | Verify live MCP stdio parity | transport-mcp |
