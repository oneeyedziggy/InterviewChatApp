# Media and notification privacy

Status: Unplanned; media and push boundaries require separate decisions.

Define allowed formats, bounded decoding, metadata stripping, storage, visibility, retention, replacement and deletion caveats before [avatars](./user-avatars.md) or other media. Do not expose avatar/profile data to plugins without a separate host-mediated grant.

For notifications, decide provider, opt-in, metadata/timing exposure and encrypted-content handling; coordinate with [mute settings](../planned-phases/INDEX.md#phase-23a). Mute must not alter authorized delivery or unread accounting. Preserve [calls](../planned-phases/INDEX.md#phase-38) P2P IP/TURN disclosure and trusted-shell capture.

Design user consent, error and privacy disclosures, then test unauthorized access, malformed/oversize files and notification leakage. No third-party service or remote push is approved by this stub.
