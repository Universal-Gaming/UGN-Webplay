# Privacy and stored data

UGN WebPlay processes temporary authentication data when the approved gateway is configured. It does not collect Microsoft passwords, email addresses, or persistent Microsoft, Xbox, XSTS, or Minecraft credentials.

| Data | Location | Lifetime and purpose |
| --- | --- | --- |
| Microsoft/Xbox/XSTS exchange tokens | Gateway process memory | Minimum required for official exchange; never written to disk/logs |
| Current Minecraft credential | Separate gateway memory map | Until its expiry, session revocation, logout or process termination |
| OAuth state/browser binding/PKCE | Gateway memory plus opaque HttpOnly transaction cookie | Up to ten minutes; consumed once/cancelled on logout or account switch |
| Opaque UGN session identifier | Secure HttpOnly host cookie | Browser session, or remembered for at most 30 days |
| Hashed UGN session ID, verified Minecraft UUID/name, timestamps | Optional protected metadata store | Remembered lifetime; no reusable credential; revoked by logout |
| Graphics/motion/volume preferences | Local browser preference key | Until restored/cleared by the player |
| Validated non-sensitive resource bytes | Bounded resource cache, separated from sessions | Evicted by budget or cleared independently; hash-checked on reuse |

A remembered browser does not provide fresh Minecraft authorization indefinitely. When live credentials expire or the gateway restarts, supported Microsoft reauthentication is required before future online-mode gameplay. Microsoft may retain its own official SSO cookies independently of UGN. Modern browser cross-site rules can require a top-level gateway visit.

Resource-pack hosts receive only credential-free asset requests. UGN does not mix account credentials into asset caches. No third-party analytics or advertising trackers are included. Compatibility checks do not save or transmit a hardware fingerprint.

The live Minecraft server may maintain separate gameplay/account records when players connect through authorized clients. This preview has not enabled browser gameplay. Use UGN’s official support channels for questions about server records.
