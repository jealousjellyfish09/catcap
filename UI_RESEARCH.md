# Catcap UI/UX research — v0.4.1 redesign

User direction (2027-01-01): get inspired by Final Cut Pro and
https://dribbble.com/search/video-editing-ui for UI/UX and features.
Inspiration only: original Catcap code, layout patterns and UX ideas —
no Apple assets, icons, branding, or copied Dribbble artwork.

Note: the Dribbble search page itself returned no readable text to our
fetcher (HTTP 202, empty body), so Dribbble-side patterns below come from
web search over video-editing UI design coverage, not from copying any
specific shot.

## Final Cut Pro patterns adopted

Sources: Apple Final Cut Pro tech specs + FCP for iPad Edit screen guide
(support.apple.com), FCP interface reviews.

- **Four-zone workspace**: Browser (left, media/content) → Viewer
  (center) → Inspector (right, contextual) → Timeline (bottom).
  Catcap already had this skeleton; v0.4.1 makes it explicit and labeled.
- **Browser tabs**: FCP switches the browser between Media and Content
  (effects, transitions, titles). Catcap: Media / Effects / Titles /
  Captions / Index tabs in the left sidebar.
- **Effects/titles browser**: searchable grid of presets, click to apply
  to the selected clip; titles are one-click styled presets.
- **Skimming**: hovering the timeline previews the frame under the
  pointer in the Viewer without moving the playhead; a skimmer line
  shows the hover position. Mouse-leave restores the playhead frame.
- **Magnetic Timeline**: clips snap together, no gaps/collisions in the
  primary storyline; Catcap adds a Magnetic toggle (snapping on/off) —
  the storyline was already gapless.
- **Roles & role colors**: video / image / title / overlay / music get
  distinct clip colors and their own lanes (T1 titles, O1 overlays,
  A1 music) so the timeline reads at a glance.
- **Timeline Index**: list of clips/titles/captions; click to jump the
  playhead and select.
- **Inspector tabs**: Video / Audio / Color groupings instead of one
  long scroll (FCP inspector sections).
- **Viewer transport + timecode**: prominent mono timecode, play/pause,
  skip-to-start; viewer zoom Fit / 100%.
- **Audio meters**: level bars beside the transport while playing.

## Dribbble-style video-editing UI patterns adopted

From current dark editor UI design coverage (graphite workspaces,
single-accent systems):

- Near-black graphite shell, layered surface ladder (canvas → panel →
  raised card → hover), hairline dividers — footage is the brightest
  thing on screen.
- One accent with consistent meaning: Catcap orange = primary/selection,
  teal = export/success. No pink in UI (logo cap only).
- Monospaced tabular timecodes that never jitter; small uppercase
  micro-labels for panel headers.
- Filmstrip thumbnails inside timeline clips; waveform strip on audio
  lanes; rounded clip blocks with role-tinted gradients.
- Card grids with hover lift for effects/titles presets; search field
  at the top of the browser.
- Soft shadows, 8–12px radii, subtle backdrop blur on modals.

## Deferred

- True connected clips / compound clips, multicam, auditions (FCP) —
  structural, later.
- Real audio waveform analysis + true peak meters (needs decoded PCM;
  v0.4.1 meters are volume-driven preview levels, waveform is a styled
  strip).
- Viewer scopes (waveform/vectorscope), 360 viewer — later.
- Resizable panel splitters / custom workspaces — later.
