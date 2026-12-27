# Threads without a vault project

New unlinked sends use T3's `projects.ensureScratch` through an authenticated API
connection. The returned ID is part of thread, response, history, import and retry
identities. The plugin does not register a project at the vault root and does not
move old conversations.

A remembered thread wins over a linked folder. For a new conversation, the nearest
explicit folder link wins. Otherwise the destination is No project, with machine
selection in the project row and no popup chooser. A configured loopback connection
is preferred; otherwise the last chosen, vault, or first connected machine is used.
Explicit machine choices, existing threads, saved retries and linked projects keep
their exact environment. A failed explicit choice cannot send on a different machine.

The ID that T3 returned is used again only while its exact connection, account,
environment, endpoint, vault and catalog workspace still match. A removed or
changed catalog entry forces a new check.

Sends, reads, controls, reply following and Codebase share the environment routing.
A route must identify the selected environment and pass an authenticated read
before it is used. A broken saved endpoint can fall back only while access opens.
No send, write or control operation is repeated through another endpoint. The
plugin does not look for runtime files or run the T3 CLI. Manual pairing works
without an account.

**New project** is an explicit choice in the project row (listed per machine when
multiple machines are available, with no popup chooser). An empty note or cancelled
workspace creation starts no thread. A missing linked project is an error.
