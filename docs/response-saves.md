# Response records and final saves

## Records

The note holds only a hidden native response container with its ID while a reply
runs. The plugin's `data.json` has a `responseBindings` map with that ID as the
key. The plugin itself does the streaming, the final check, the recovery copies,
Stop and the final write.

Each record has a logical clock and a device actor, so devices merge records in
the same way in any order. A device-local copy keeps them when an older settings
file replaces a newer one. Received prose, final bodies and stream events never
enter `data.json`; the prompt, steering inputs and presentation options do, because
each device must produce the same result.

A note reconnects when its exact empty anchor and its record are both present,
in any order of arrival. At start, the plugin also checks the recorded closed
notes, one file at a time, without an editor. Only a matching empty anchor starts
a watch. A read failure is tried again after five seconds. A completed note, a
missing anchor and a stopped reply start nothing.

For an old `t3-response-binding` comment, the settings record is stored first.
Then only a valid comment beside its exact unique empty anchor is removed. A
storage failure leaves the note unchanged.

Every device must sync the community-plugin data and use the same configuration
folder. A setup that syncs only Markdown cannot transfer the records. Obsidian
Sync does not sync other JSON files in the plugin folder, so do not add a second
settings file.

## Final save

A final save never waits for Sync. Sync state is diagnostic data, not permission
to write. A closed destination note is saved through the same checked file write;
it is not opened.

The write reads the file, merges compatible editor text and needs agreement of
all source panes. Inside Obsidian's `vault.process` it checks the file identity,
the panes, the response record and the bytes on disk again. Then it reads the
saved bytes back. A changed note refuses the save; old text never overwrites
newer text. A frozen reply after Stop uses the same path.

Compatible incoming changes use the native three-way merge. Overlapping changes
keep both versions and block unsafe autosaves. These checks are local: they do
not detect unsent edits of an offline device, and there is no lock across devices.

`response-status` returns `pendingSaveReason` while a local reply waits. It is a
current observation, not a log.

## Imports

**Import response** closes its dialog at once. Import, saving and the optional
**Follow future runs** continue, and notices show progress and errors. A second
click cannot start another import. The result is `saved`, `pending` with its
reason, or `streaming`; a pending reply is never reported as saved.

A repeated import finds the existing record, registers the same response ID and
adds no second block or prompt. A pending container without a record can recover
from the selected run and the import receipt, also after a note move. A saved
response and later user edits stay.
