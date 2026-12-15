# User avatars

Explore user avatars, including how they are selected, stored, shared, and displayed.

Status: Unplanned; scope and design are open.

## Initial direction

- The first implementation should support user-uploaded images.
- A built-in image collection is a possible later enhancement. It could allow users to choose a default image or select randomly from defaults, including procedurally generated, non-LLM images.
- Do not include LLM-generated avatars in the proposed default-image scope.

## Decisions still needed

- Decide whether an avatar belongs to an account, a server, or a more specific context.
- Define who can see or reuse an avatar and how users remove or replace it.
- Specify accepted formats, size limits, fallback behavior, and the storage/delivery privacy boundary before implementation.
- Do not expose profile/avatar data to plugins without a separate, explicit host-mediated grant.
