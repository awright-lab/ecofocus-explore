# Dashboard publishing recovery

Saved snapshots are browser-local. Their viewer route reopens a stored version in
the same workspace; it is not a public share link. The snapshot reader can find
pages by title or page number without changing the snapshot. Folder editing,
viewer-owned saved views, and server sharing are not restored by this change.

## Hosted milestone: private, read-only first

The recovered prototype assumed a separate username/session and database stack.
Keep the current Study Library identity and ownership model instead. Implement
the first hosted version with one owner and one explicitly granted synthetic
viewer, with sign-in required. Do not enable anonymous links, reader exports,
live re-querying, or viewer-saved views in this milestone.

- Author builds an immutable, versioned collection of approved pages and
  aggregate results, with a review of the fields included. Do not serialize the
  editor draft, imported source rows, draft history, or hidden objects.
- The server identifies the requester and checks the publication and active
  grant on every open, page read, and asset request. Client state is not an
  access decision. Keep source studies private; viewers are not study owners.
- Grant and revoke access from an explicit owner action. Unpublishing revokes
  access to the entire version without deleting the source study.
- Rehearse using only synthetic reports. Verify owner and intended viewer
  access, unrelated and signed-out denial, exact version after a draft edit,
  and denial after revoke or unpublish. Review the actual response for draft
  and source data before considering a hosted preview.

No shared settings, database migration, or publication is needed for the local
page navigation change.

## Offline read-only rehearsal

The first package only supports an explicitly selected unweighted summary
frequency table from the built-in sample. Its title, page names, and table names
come from review input, not the draft. Values and category labels must match
the built-in fixture; a claimed source name alone is not enough. The package
contains those display labels and percentage cells, never imported rows,
analysis settings, statistical metadata, source IDs, or unselected pages.
The isolated view consumes that package, not a report draft. It does not write
storage, share a link, or check hosted viewer access.

This is a deliberately narrow offline proof, not a general-purpose privacy
policy. A real-data release still requires disclosure review, server-side
ownership and grant checks, and an actual revoke/reopen rehearsal.
