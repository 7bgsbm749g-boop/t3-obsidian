# Android test device

`scripts/obsidian-mobile-lab.py` runs a private Android emulator with the real mobile
Obsidian app. Use it for mobile editor, note storage and process suspension checks
without a physical phone. It installs checksum-pinned official builds of the Android
emulator, Android 15 (API 35, x86_64) and Obsidian 1.15.0.

It needs Linux with KVM, membership of the host user in the `kvm` group and the
`t3-session` command, which owns the emulator and its private ADB server. The device
state is in `~/.local/share/t3-obsidian-mobile-lab`; `T3_MOBILE_LAB_ROOT` selects
another dedicated directory. A marker file prevents use of an unrelated directory. No
real vault, plugin settings or credentials are copied into the device.

The emulator uses console port 5580 and the ADB server uses loopback port 5041. An
operation lock runs one command at a time. The guest has 1536 MiB of memory and a
768 MiB data image, so this is a functional test device and not a performance
reference. `setup` checks the disk space, sizes, checksums and archive paths.

## Commands

Give each command a new evidence directory outside the checkout. The script refuses a
directory outside its evidence store and names the accepted location.

```sh
python3 scripts/obsidian-mobile-lab.py setup --evidence EVIDENCE/setup
python3 scripts/obsidian-mobile-lab.py start --evidence EVIDENCE/start
python3 scripts/obsidian-mobile-lab.py status --evidence EVIDENCE/status
python3 scripts/obsidian-mobile-lab.py install-app --evidence EVIDENCE/install
```

Wait for `bootCompleted: true` before `install-app`. On first use, create a vault with
the name **T3 Mobile Lab** in App storage, continue without Sync, and leave Restricted
mode in the Obsidian settings. Obsidian can then load a plugin that was enabled
before; do not enable the same plugin a second time during that load.

Install a directory with `main.js`, `manifest.json` and `styles.css`, then restart the
app. Never use the `data.json` of a real vault.

```sh
python3 scripts/obsidian-mobile-lab.py install-plugin --plugin-dir ARTIFACTS --evidence EVIDENCE/plugin
python3 scripts/obsidian-mobile-lab.py restart-app --evidence EVIDENCE/restart
python3 scripts/obsidian-mobile-lab.py run --scenario suspension --freeze-seconds 10 --evidence EVIDENCE/suspension
python3 scripts/obsidian-mobile-lab.py run --scenario pane-gap --evidence EVIDENCE/pane-gap
python3 scripts/obsidian-mobile-lab.py run --scenario closed-destination --evidence EVIDENCE/closed
python3 scripts/obsidian-mobile-lab.py stop --evidence EVIDENCE/stop
```

`backup-plugin --backup-dir DIR` copies the installed files with a checksum manifest
into an empty directory outside the checkout. `restore-plugin --backup-dir DIR`
refuses a backup with missing, empty or changed files. `install-plugin` and
`restore-plugin` flush the guest after each push and compare the Android checksums.

## Scenarios

`run` waits for plugin startup, installs the fixture
`tests/native/mobile-recovery-lab.js`, compares the editor with the saved note, and
deletes its notes through Obsidian, also after a failed assertion. A run with
unfinished cleanup has not passed. The fixture supplies a synthetic T3 completion.

- `suspension` sends Obsidian to the background and stops the app and WebView
  processes with `SIGSTOP`. The reply completes while they are stopped, then the same
  processes continue. A reused process ID never gets the signal.
- `pane-gap` lets the plugin see one temporarily empty editor while the saved reply
  position is intact. The reply must not be retired unsaved.
- `closed-destination` closes the note before completion and opens it again after the
  save.
- `recover-existing` checks a fixture that an earlier run left in place, for example
  after a plugin update.

`freeze` and `thaw` run the suspension steps separately. Always run `thaw`, or stop the
emulator. `capture` saves a screenshot, the accessibility tree and a bounded log.
`attach` opens a loopback debugging port for the current app process; get a new one
after an app restart. `scripts/mobile-cdp.mjs` accepts only a loopback endpoint of the
Android package `md.obsidian`.

## Memory and stop

Guest memory is host memory, and the emulator adds its own graphics buffers, so the
session budget is 3584 MiB (`SESSION_MEMORY`). `status` reports the use. Host memory
grows with continuous use. In a long run, call `restart --if-older-than 10` between
rounds; it restarts the emulator when the session is at least 10 minutes old or the
device is offline.

`stop` flushes the guest and powers Android off. Without the flush, files that were
just pushed can be empty after the next start. If neither the flush nor the power-off
succeeds, `stop` fails, keeps the emulator and prints the command that ends it. A
device that is already offline cannot be flushed; `stop.json` then has
`flushed: false`.

## Limits

These runs prove the behaviour of Android Obsidian and its note storage with synthetic
T3 input. They do not prove a provider round trip or Obsidian Sync. Suspension on
Android is only an approximation of iOS background freezing and does not reproduce
WKWebView or iOS storage.
