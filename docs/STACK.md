# Clawd's stack, and why

The idea throughout is to use as few moving parts as possible: one framework, two dependencies, no build step.
This page explains each choice, why it was made, and what it costs.

## Electron: the desktop app

A desktop pet needs a window that is transparent, frameless, always on top and kept off the taskbar. Its empty
areas must let clicks through to the desktop, and it needs a tray icon. Electron does all of that with built-in
options, like `transparent: true` and `setIgnoreMouseEvents(…, { forward: true })`. It also runs on Windows,
macOS and Linux from one codebase.

**Alternatives not picked:**

- **Tauri** would make a much smaller app, a few MB instead of about 100 MB, and use less memory. But it needs a
  Rust toolchain. Its see-through windows and click-through also vary more between operating systems, because
  each one uses its own web engine. Electron ships Chromium, so the cat looks and behaves the same everywhere.
- **A fully native app** (C#/WPF, Swift and so on) would be the lightest of all. But it would be a different app
  for each operating system, and drawing and animating a cat is much more work there than in web tech.

**The cost:** Electron is heavy. The download is large and it uses roughly 100 to 150 MB of RAM for what is a
small cat. For a hobby project that's an acceptable price for how fast it is to build and how reliable the
transparent window is. It's the first thing to revisit if size matters.

## Plain HTML, CSS and JavaScript, with no framework

The interface is one cat, one speech bubble and one chat panel. React or Vue would add a build step, a bundler
and dozens of packages for very little benefit at this size. Without them you can edit a file and simply restart
Clawd, with no compiling. Anyone who knows basic web development can read the whole app.

**The cost:** the state is managed by hand, with a `state` object and CSS classes. That's fine at about 700
lines, but it would get messy if the UI grew a lot. A framework would be worth it at that point.

## SVG and CSS animation for the cat

The cat is drawn as vector shapes in the page, with named parts like `tail`, `ear`, `eyes` and `paws`. That
brings several benefits:

- **It's sharp at any screen scaling.**
- **Each part can move on its own.** The tail wags, the ears twitch and the eyes blink, all in CSS. A mood is
  just a class on the cat, such as `sleeping` or `workout`. The JavaScript only switches classes on and off, and
  the stylesheet does the animating.
- **Recolouring is nearly free.** The colours are CSS variables, which is how the colour skins work without any
  new drawings.
- **The activity props are just more shapes.** The book, phone, dumbbells and console needed no image files.

Picture skins (PNG or GIF sprites) are also supported for people who'd rather draw their own pet. That's how
Pixel Clawd works.

## The Anthropic SDK, called from the main process

The official `@anthropic-ai/sdk` handles streaming, retries and the different error types. The important
decision is *where* it runs: in Electron's main process, never in the page. That means the API key, network
access and the file system are all out of the page's reach. The page can't even read the key back. Claude's
replies are displayed in the page, so this matters. Even if a reply contained something nasty, it couldn't get
at anything.

**Model choice:** Claude Opus 5.5 with `effort: "low"` and streaming. The aim is the best answers with quick
replies, and streaming makes the text appear as it's written. The obvious trade-off is cost. Opus is the most
expensive model, and Haiku 5.5 would be much cheaper and still good for casual chat. It's a one-line change
(`MODEL` in `src/main.js`), and the right choice depends on who pays for the key.

## Security pieces, all built in

- **Electron's sandbox and context isolation, plus a small preload bridge.** The page gets exactly the functions
  in `src/preload.js` and nothing else.
- **A strict Content Security Policy.** The page can't load outside scripts, run inline code or connect
  anywhere.
- **`safeStorage` for the API key.** It uses the operating system's own protected storage (DPAPI on Windows,
  Keychain on macOS), so no extra package is needed.
- **A small, purpose-built markdown renderer** (`src/renderer/markdown.js`). Clawd only needs bold, italics and
  code. A full markdown library plus an HTML cleaner would be much more code than the roughly 25 lines here.
  Those lines are easy to check: everything is turned into plain text first, and only a few simple tags are
  added back.

## Skins as folders of JSON and images

A skin is a folder with a `skin.json` and optional pictures. Anyone can make one with a text editor and an image
editor. No plugins or code are involved, so a downloaded skin can't run anything. It's still validated strictly:
hex colours only, file sizes limited, and no paths or symlinks that lead outside the folder.

## Image scripts with no dependencies

The tray icon and Pixel Clawd are drawn by small Node scripts that write PNG files directly, using about 70 lines
in `scripts/png.js`. An image library like `sharp` or `canvas` downloads large native binaries and can be painful
to install on Windows. Writing PNGs by hand is simple, and the images can be rebuilt with a single command.

## In short

| Choice | Main reason | Main cost |
|---|---|---|
| Electron | Reliable transparent, click-through window on every OS | Big download, about 100+ MB RAM |
| No framework | No build step, easy to read | Hand-managed state |
| SVG + CSS | Sharp, animatable, recolourable | Drawing in code is fiddly |
| SDK in the main process | API key and network kept away from the page | None really |
| Opus 5.5, low effort | Best answers, quick replies | Higher cost than Haiku |
| Own markdown and PNG code | Fewer packages, easy to check | Only does what Clawd needs |

The whole app has two dependencies: `electron` and `@anthropic-ai/sdk`.
