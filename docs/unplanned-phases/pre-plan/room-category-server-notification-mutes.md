# Room, category, and server notification and mute settings

Status: Pre-plan; scope, inheritance, and notification behavior are open.

## Goal

Let users control notifications and mute behavior at room, category, and server scope, with understandable inheritance and overrides.

## Initial direction

- Provide settings at each requested scope and show the effective setting at the room level so inherited behavior is not a mystery.
- Define precedence explicitly. A likely model is server default → category override → room override, with a way to inherit/reset rather than copying parent values.
- Treat mute as a client-side attention/presentation preference, not a membership, access, encryption, or message-delivery change. Muting must not silently prevent the user from fetching or decrypting otherwise authorized messages.
- Keep notification preferences separate from unread accounting and durable ownership notices. Phase 12's notifications are ownership-event delivery, not the general message-notification feature proposed here.
- Do not add plaintext message, room, category, or user names to server-visible notification metadata. Any remote push or cross-device preference sync needs its own privacy and encryption decision.

## Decisions for the next planning round

- Define which outputs are controlled: in-app badges, sounds, desktop/OS notifications, push notifications, or some subset.
- Decide whether mute suppresses all activity, only sounds/OS alerts, or selected event types; define how future @mentions interact with mute.
- Define inheritance and overrides, including what happens when a room changes category or a category/server is deleted.
- Decide whether settings are device-local or synchronized across a user's devices, and how temporary mutes or scheduled quiet hours behave.
- Clarify effects on unread counts, active-room behavior, and reconnect/catch-up after a device is offline.

## Related phases

- [Phase 11: Menu and list systematization](../../planned-phases/INDEX.md#phase-11) owns settings/action placement.
- [Phase 12: Ownership and durable notifications](../../planned-phases/INDEX.md#phase-12) is prior art for durable ownership notices, but has a different purpose and audience.
- [Phase 23: Chat sync on Automerge](../../planned-phases/INDEX.md#phase-23) owns chat unread semantics and delivery behavior that notification preferences must preserve.
- [Room, user references, and pings](./room-user-references-and-pings.md) will need a compatible decision for mention alerts.
