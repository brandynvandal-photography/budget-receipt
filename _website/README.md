# inmystash.com

The marketing and legal site. It is separate from the app and is hosted on Netlify.

    node _website/build.mjs   # pages/ + static/ -> _website/site

- `pages/*.html` hold a title, a description and the page body. `build.mjs` adds the header and footer.
- `static/_redirects` holds addresses the app relies on: `/pass`, `/give-monthly`, `/give-once`, `/security`.
  The app also links to `/connect`, `/pricing`, `/support`, `/privacy` and `/terms`. Don't remove any of them.
- `static/_headers` allows no inline styles and no scripts, so keep all styling in `style.css`.
- The answers in "Try it" were copied from the real app with sample data.
- Copy style: short sentences, no commas, no dashes. The legal pages keep their own wording.
