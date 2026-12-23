# NearShare Material 3 spec

Light surfaces use each palette's seed hue. The page base targets L* 93 and C* 13, with a large primary and tertiary wash. Cards use a lighter tinted surface and a tonal outline. The selected tab and tile icon wells use the primary container, with a darker primary icon. Filled primary buttons keep their contrast-tuned foreground. Glass blends the tinted surface with the page behind it. High contrast uses the opaque treatment. The progress palette and dark surfaces retain their existing contrast roles.

Settings lives in the header. Devices, Send, Inbox, History and Notes stay in the bottom bar or landscape rail. Each compact destination has a 48 CSS pixel or larger touch target and at least a 12 CSS pixel label. The selected destination is announced by its current-page state. [Material 3 navigation bar](https://m3.material.io/components/navigation-bar/guidelines) · [Android navigation guidance](https://developer.android.com/develop/ui/compose/components/navigation-bar)

At phone widths, Send uses two columns and reserves room for the measured action bar, navigation and safe-area insets. The action bar is opaque, with a labeled empty state before selecting files.

The client opening page centers a single Join card within the safe area. The code group has six outlined fields, a focus ring and a helper. The Pair action sits immediately after the code, followed by Scan QR code and the More ways disclosure. File history lives in Recent. [Screenshots and rendered contrast checks](screenshots/join-opening.md)

Material Color Utilities offers Tonal Spot, Vibrant and Expressive schemes. The latter two can change the hue relationships between roles. NearShare derives light surface tones from its existing palette seeds in CSS so users keep the same selected color across Material and Glass. There is no runtime color library. [Material Color Utilities scheme guide](https://github.com/material-foundation/material-color-utilities/blob/main/dev_guide/creating_color_scheme.md)

The procedural dune scene shares the selected palette. Dark mode uses a star field and slow accent haze, and light mode uses a paler dawn sky and stronger tonal contours. Reduced effects use a static scene. Off and high contrast use the tonal page background.

The wave layers translate across repeated vector tiles. Full effects and the flowing-wave preference enable them. Scrolling and app backgrounding pause the compositor animations. On coarse-pointer layouts, scrolling panels use tonal surfaces with reduced blur.

Transfer and storage meters share one progress component. Material uses a solid fill. Glass uses a tonal gradient and inner highlight. Paused, verifying and failed states use texture, motion or text as well as color. Reduced motion disables the animated indicators. Storage warns below 15% free and uses the critical treatment below 5% or when a known incoming transfer exceeds available space.
