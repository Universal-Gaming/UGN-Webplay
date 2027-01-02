# Privacy and stored data

UGN WebPlay processes temporary authentication data when the approved gateway is configured. It does not collect Microsoft passwords, email addresses, or persistent Microsoft, Xbox, XSTS, or Minecraft credentials.

| Data | Location | Lifetime and purpose |
| --- | --- | --- |
| Microsoft/Xbox/XSTS exchange tokens | Gateway process memory | Minimum required for official exchange; never written to disk/logs |
| Current Minecraft credential | Separate gateway memory map | Until its expiry, session revocation, logout or process termination |
| OAuth state/browser binding/PKCE | Gateway memory plus opaque HttpOnly transaction cookie | Up to ten minutes; consumed once/cancelled on logout or account switch |
| Opaque UGN session identifier | Secure HttpOnly host cookie | Browser session, or remembered for at most 30 days |
| Hashed UGN session ID, verified Minecraft UUID/name, timestamps | Optional protected metadata store | Remembered lifetime; no reusable credential; revoked by logout |
| Nonce-bound browser handoff | Gateway/browser memory | At most 60 seconds; one redemption to the exact frontend origin |
| Opaque UGN admission authorization / connection ticket | Browser/gateway memory only | General authorization at most five minutes; ticket at most 30 seconds and one use; revoked with the UGN session |
| Restricted resource-pack capability | Separate private browser field / gateway hash and originating lease | After admission expires, authorizes only registered packs on its already authenticated live connection; revoked on lease close, logout or session expiry, cleared by new sign-in/logout/disposal; no storage or URLs |
| Graphics/motion/volume preferences | Local browser preference key | Until restored/cleared by the player |
| Validated non-sensitive resource bytes | Bounded resource cache, separated from sessions | Evicted by budget or cleared independently; hash-checked on reuse |

A remembered browser does not provide fresh Minecraft authorization indefinitely. When live credentials expire or the gateway restarts, supported Microsoft reauthentication is required before future online-mode gameplay. Microsoft may retain its own official SSO cookies independently of UGN. Modern browser cross-site rules can require a top-level gateway visit.

Resource-pack hosts receive only credential-free asset requests. UGN does not mix account credentials into asset caches. No third-party analytics or advertising trackers are included. Compatibility checks do not save or transmit a hardware fingerprint.

The resource gateway buffers at most two capped approved downloads while verifying their server-provided hashes, then releases the bytes after response completion, cancellation or timeout. Only registered packs for the matching live lease can be retrieved. Original resource URLs, cookies and authorization headers are excluded from operational logs. Browser asset caches can persist non-sensitive content across reloads and can be cleared separately from account sessions.

The live Minecraft server may maintain separate gameplay/account records when players connect through an authorized browser or desktop client. Operational readiness and completed live acceptance are reported separately. Use UGN’s official support channels for questions about server records.
