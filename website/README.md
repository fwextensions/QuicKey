# QuicKey website

The site at https://fwextensions.github.io/QuicKey/, built with [Astro](https://astro.build).

## Preview locally

```
cd website
npm install
npm run dev
```

Then open http://localhost:4321/QuicKey/.  Pages reload as you edit them.  `npm run build` writes the finished site to `website/dist`, and `npm run preview` serves that build.

## Where things are

- `src/pages/index.astro` is the home page.  Its search demo (`src/components/SearchDemo.astro`) ranks the sample tabs in `src/data/demo-tabs.js` with the extension's own scoring code, imported from `../src/js/popup/score`.
- `src/pages/*.md` are the guide, ctrl-tab setup, release history, support and privacy pages, laid out by `src/layouts/Doc.astro`.  Add each release's notes to the top of `src/pages/releases.md`.
- `src/data/shortcuts.js` holds every default shortcut.  The home page cards and the cheat sheet (`src/pages/shortcuts.astro`) are generated from it.
- `src/styles/global.css` defines the colors once as `light-dark()` pairs, so the site follows the OS theme.
- `public/` is copied to the site as is.  The repository's main README also uses the images in `public/img`.
- `store-descriptions/` holds the text of the browser store listings.  It isn't published.

In the markdown pages, write a shortcut that differs between operating systems as `<b><kbd>alt</kbd><kbd>Q</kbd></b> (<b><kbd>ctrl</kbd><kbd>Q</kbd></b> on macOS)`, optionally followed by `, <b>…</b> on Linux` inside the parentheses.  The site then shows only the keys for the reader's OS.

## Publishing

`.github/workflows/website.yml` builds and deploys the site to GitHub Pages on every push to `master`, so a release publishes it with no extra step.  It needs the repository's Pages source set to *GitHub Actions* under Settings > Pages.
