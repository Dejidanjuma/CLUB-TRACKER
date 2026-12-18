# Native ETN Release A

This branch contains the qualified native transfer monitor and its integration hook on the GitHub baseline 451ef4dce192c3595786260e553eb1325e38d957.

Oracle production was updated in place, retaining 64 pre-existing production-only lines. Those lines are absent from this GitHub baseline. This branch is therefore not a byte-for-byte copy of the running production tree. Reconcile those changes through an authorized secret-safe review before any replacement deployment. Do not deploy this branch to a legacy service.

The native monitor defaults to disabled. Production activation uses a service-specific systemd drop-in. Direct native transfers are covered. Internal tracing and swap classification remain deferred. No Telegram test messages are required.

Run `node --test` on Node 22. The release uses the existing SQLite database and dedicated wallet intelligence sender. Disable the native flag to stop scanning. Preserve the database and its WAL during rollback.
