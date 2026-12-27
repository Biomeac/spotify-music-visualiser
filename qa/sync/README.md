# Lyric sync QA

Three checks, from the narrowest to the widest. `--src` points any of them at another checkout, so a fix can be compared with the version before it.

| Check | What it answers | Command |
| --- | --- | --- |
| Word timing | With only line times, how far are the estimated words from the real singing? 79 songs, 18,197 words, 4 languages. | `node --experimental-strip-types qa/sync/words.mjs` |
| Live lookup | What do popular songs get from the lyric services, and does it agree with hand-timed lyrics? | `node --experimental-strip-types qa/sync/live.mjs` |
| Playback | Is the word lit on screen the one at the player's position, through seeks, pauses and song changes? | `npm run build && node qa/sync/playback.mjs` |

The first and third need the hand-timed songs, which have their own licences and are not in this repository:

    GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/f90/jamendolyrics
    export JAMENDO_DIR=$PWD/jamendolyrics

The playback check also needs Playwright with Chromium. The live check needs `lrclib.net` and `raw.githubusercontent.com`.

## What is real and what is simulated

The playback check runs the app's real main process and real UI, and really executes its Spotify scripts. Spotify itself is a stand-in with small random delays. So these are **not** covered and need a Mac with Spotify playing:

- how the real Spotify app reports its position, and how steadily
- the delay between Spotify's position and the sound, for the Mac's speakers and for Bluetooth
- Spotify's crossfade, ads and buffering

Errors are "app minus real" in milliseconds, so a minus sign means the word lit up early. The app aims to be 60 ms early on purpose.
