# Device sign-in recovery

Each Obsidian client keeps its own T3 account and environment credentials. A note
and its response record can reach a client without usable credentials. An expired
session must not leave that client looking signed in, or show a completed run as
active work.

An expired-account error clears the account credentials on that device only.
Shared project links, response records and manual pairings stay. The email and an
expired flag stay in device storage, and settings offer **Refresh authentication**
with the email filled in. Network and service failures do not sign out a valid
account. A manual session on a shared managed connection stays usable while its
exact URL, environment and expiry are valid.

A response that waits for sign-in keeps its anchor and received text. Its status
and its **Sign in** button are display-only; the button opens the plugin settings.
Rejected background reads pause until sign-in. A successful sign-in, or a
successful manual pairing for that environment, wakes the paused responses and
retries failed HTML results. It reads the existing T3 work and never sends the
prompt again. A safe read can renew a rejected managed environment token once;
mutations are not retried here.
