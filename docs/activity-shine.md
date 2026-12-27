# Activity text shine

Shine is the plugin's only loading decoration. Active navigation titles, response
headers, activity labels, running tools, context compaction, worktree setup labels,
file-opening notices and running entries in the run picker use the same moving
highlight. There are no loading rings or circular borders. Worktree stages keep their
terminal status icons.

Saved loading markers stay in the note but are hidden, because Stop and recovery use
their identities. A tool label shines while its status is `inProgress`; completion,
failure and Stop remove the shine without new markers in the saved response.

The highlight is 4.5 rem wide with a core from 40% to 60%, and one cycle takes 2.2
seconds. In `styles.css`, `--send-to-t3-shine-highlight` (100%) is the white mix of
the moving layer only. `--send-to-t3-shine-text-opacity` (50%) is the paint of the
text under it, the same in dark and light themes and for selected and unselected
titles. Title fonts and colours belong to the theme.

Thinking, tool, compaction and setup rows use the interface font, UI-small size,
normal weight and muted colour. The absolute size stops nested tool groups from
shrinking their labels again.

One observer pauses hidden and offscreen labels. Reduced motion, forced colours and
browsers without gradient text show ordinary text. Explorer decorations cover each
workspace window and are cleared only from a window that closes.
