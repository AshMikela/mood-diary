# Mood diary

A simple, private mood diary for your phone. Move a light to where you are, add a word if one fits, save. Over the days it shows what affects your mood and what seems to help.

**Your diary never leaves your phone.** There is no account and no server: check-ins are kept in the browser's storage on the device. This site only hands out the app's files.

## Install on Android

1. Open the app's address in Chrome (not inside another app, such as a chat app's built-in browser).
2. A card at the bottom offers **Add to home screen**. Tap it. If no card appears, tap the ⋮ menu, then **Install app** or **Add to Home screen**. In Samsung Internet, tap ≡, then **Add page to**, then **Home screen**.
3. Open **Mood** from your home screen. It works offline.

Reminders come from your calendar: in the app, open Settings and tap **Add to Google Calendar** for each reminder.

## How it's made

The screens and their logic come from the design canvas (`canvas/Playtest.dc.html`, `canvas/Glow.dc.html`, `canvas/mood.css`). `build.py` turns them into the app in `docs/`, which GitHub Pages serves:

- `src/runtime.js` draws the canvas screens in a phone browser.
- `src/install.js` shows the "Add to home screen" card in a phone browser, never inside the installed app.
- `src/app.js` swaps the play test's sample data for your own diary.
- `src/screens.html` holds the app's own Settings and Help screens.

Rebuild after changing anything: `python3 build.py`.

Not therapy or medical advice.
