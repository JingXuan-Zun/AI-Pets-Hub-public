# electron/vendor

Small modules that come with the app itself instead of as npm dependencies, because a new npm
dependency ends the small online updates (scripts/online-update-shell-smoke.mjs).

- `unpdf` 3.1.0, https://github.com/unjs/unpdf, MIT (with pdf.js, Apache-2.0; licenses beside the code).
  Unchanged, except that its folder `dist` is called `lib` here (git ignores `dist`) and the type
  files are left out.
