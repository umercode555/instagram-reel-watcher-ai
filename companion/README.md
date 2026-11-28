# Companion

A personal AI companion for Android and Chrome. Share a Reel (or any link) and it **watches, listens, understands, searches the web, and saves** the result to a searchable library. Talk to it by voice or text, from inside the app or from a floating bubble over Instagram.

```
android/     Android app (Kotlin shell + shared web UI)        -> built by GitHub Actions
extension/   Chrome extension (side panel + right-click save)
web/         The UI, shared by Android and Chrome (Google Sans, light + dark, SVG icons only)
backend/     Node server: yt-dlp + ffmpeg + Groq Whisper + Gemini 3.8 Flash
.github/workflows/build-apk.yml
```

## How it works

```
Instagram -> Share -> Companion app -> your server
                                         1. yt-dlp downloads the Reel      (or you upload the file)
                                         2. ffmpeg -> audio  -> Groq Whisper -> transcript
                                         3. ffmpeg -> frames ----+
                                         4. Gemini 3.8 Flash reads caption + transcript + frames -> JSON
                                         5. Gemini + Google Search looks up AI models/tools/books mentioned
                                         6. Saved: title, link, summary, transcript, picks, steps, facts
Library is stored on your phone (works offline) AND on your server; they sync automatically.
```

## What is and is not possible (honest version)

| Feature | Reality |
|---|---|
| Share a Reel to the app | **Works.** Instagram's Share menu sends the link. |
| Download the Reel | **Often works, not guaranteed.** `yt-dlp` fetches public Reels, but Instagram blocks many cloud/datacenter IPs and sometimes demands a login. Best results: run the server on your **own PC/home network** (residential IP), or add Instagram cookies. If the download fails the app tells you, still reads the public caption, and offers **"Choose the video file"** to upload the video manually (also: share a saved video file straight to the app from your gallery). |
| Frames + audio understanding | **Works** (ffmpeg frames to Gemini, audio to Groq Whisper). |
| "Listen while I watch" | **Partly.** Android has no way to read Instagram's internal audio. What it does allow: *MediaProjection* screen capture plus *AudioPlaybackCapture* (Android 10+), after you accept a system prompt each session. It records the sound the phone plays and takes a screenshot every few seconds. It only gets sound if the playing app permits capture (Instagram may or may not; DRM content never). If audio is blocked, the server detects silence, tells you, and still analyzes the screen pictures. Implemented as the **Listen along** button. |
| Floating bubble over other apps | **Works** using Android's overlay permission (`SYSTEM_ALERT_WINDOW`) and a foreground service. You grant it once. |
| Voice in/out | Mic -> Groq Whisper -> Gemini -> Android's built-in text-to-speech (free, offline). |
| Image / screenshot analysis | Gemini 3.8 Flash (`gemini-3.8-flash`). |

### Free-tier limits
* **Gemini** (Google AI Studio key): free, but with per-minute and per-day request caps that Google changes and shows only in your own dashboard: https://aistudio.google.com/rate-limit . The server automatically falls back to `gemini-3.5-flash-lite`, then `gemini-2.5-flash`, if the main model is rate-limited. Processing one Reel costs 2 to 3 requests.
* **Groq Whisper**: free tier, 25 MB per audio file (the server compresses audio to ~0.25 MB per minute), plus requests-per-minute / per-day caps.
* **Free hosting** (Render, etc.) sleeps when idle and has no permanent disk. The app keeps its own copy of your library and re-syncs it to the server, so nothing is lost.

## 1. Run the backend

You need two free keys: **Gemini** https://aistudio.google.com/apikey and **Groq** https://console.groq.com/keys

### Option A: on your own Mac/PC (recommended; this is why your old tool never got blocked)
Your old transcriber works because `yt-dlp` runs on **your computer, on your home internet**. Instagram trusts that; it blocks most cloud servers. Run this server the same way:
```bash
brew install node ffmpeg yt-dlp          # once
./scripts/run-local.sh                   # first run creates backend/.env: paste your two keys + a long APP_TOKEN, run again
```
It prints a **CONNECTION CODE** using your computer's Wi-Fi address (for example `http://192.168.1.20:8787`). Phone and computer must be on the same Wi-Fi, and the computer must be awake. macOS may ask to allow incoming connections: click Allow. To use it away from home, run a free Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:8787`) and set `PUBLIC_URL` to that https address.
Download order: full video (for pictures + sound), then **audio only** (exactly like your old tool's `bestaudio`) if video fails. If you want, set `YTDLP_COOKIES_BROWSER=chrome` in `.env` to reuse your logged-in browser for private/age-gated posts.

Docker alternative: `cp backend/.env.example backend/.env`, fill it in, `docker compose up -d --build`, then `docker compose logs companion`.

### Option B: Render.com (free)
Push this repo to GitHub, then Render > New > Blueprint > pick the repo (`render.yaml`). Set `GEMINI_API_KEY`, `GROQ_API_KEY`, `PUBLIC_URL` (your `https://xxx.onrender.com`). Open the service logs and copy the **CONNECTION CODE**. Expect Instagram downloads to be blocked more often from cloud IPs; use the upload fallback or cookies.

### Optional: Instagram cookies
Export `cookies.txt` (Netscape format) from a browser logged in to a spare Instagram account, then set `INSTAGRAM_COOKIES` to its text (or its base64). Use a throwaway account.

Test without keys: `cd backend && npm install && npm test` (runs the whole pipeline against a fake Gemini/Groq).

## Copy a link and it saves itself
* **Android:** turn on the floating bubble once. After that, copy a Reel link in Instagram ("Copy link") or any browser. The bubble service notices the copy, the server downloads and transcribes it in the background, and you get a notification ("Saved: ..."). Turn on *Read it to me when ready* to hear the summary. Honest limits: since Android 10 only the focused app may read the clipboard, so the service briefly gives an invisible 1-pixel window focus to read it; Android 12+ may flash a "pasted from clipboard" notice; some phone brands block this, in which case the app picks the link up the moment you open it (or share the link instead).
* **Chrome:** when you click back into the browser window or open the side panel, a copied video link is saved automatically. Browsers cannot watch the clipboard while idle.
* Switch off in Settings > Copied links.

## Conversation and memory
The chat sends the last 30 messages every time, so follow-ups like "the second one" or "why?" work. Older messages are folded into a running summary. Separately it learns lasting facts about you (name, tastes, goals) and keeps them in *What I remember about you* (Settings), where you can delete any item or everything. Memory is stored on the phone and synced to your server, so the Chrome extension shares it. After a link is saved it is attached to the chat automatically (with its full transcript), so you can say "give me the steps" right away. Turn on **Hands-free** (wave icon in the chat) to talk back and forth: it listens, notices when you stop speaking, answers aloud, then listens again.

## 2. Build the Android app
1. Upload this whole folder to a GitHub repository.
2. GitHub > **Actions** > **Build Android APK** > **Run workflow**.
3. When it finishes, open the run and download the **Companion-APK** artifact (a zip containing `Companion.apk`).
4. On the phone: open the APK and allow "install unknown apps". Updates install over the old version because the repo includes a fixed signing key (`android/app/companion.keystore`; it is for personal sideloading, so make your own if you ever publish).

First launch: Get started > paste the **connection code** > Connect. Done.

Using it
* **Instagram > Share > Companion.** The app opens, shows progress, then "Back to where I was".
* **Floating bubble:** Home > Floating bubble. Allow "display over other apps". Tap the bubble anywhere for a chat panel; paste a link there to save it; use the mic to talk.
* **Listen along:** Home > Listen along, accept Android's prompt, watch your video, press **Stop and save** (also in the notification).

## 3. Chrome extension
1. The same Actions run also produces **Companion-Chrome-Extension** (or just use the `extension/` folder).
2. `chrome://extensions` > Developer mode > **Load unpacked** > choose the `extension` folder.
3. Click the toolbar icon: side panel opens. Paste the connection code in Settings. Right-click any page, selection or link > **Save to Companion**. Works with YouTube/TikTok/Instagram links too.

After editing `web/`, run `./scripts/sync-ui.sh` to copy it into the extension.

## Verified vs not verified
Tested here: the backend end to end (upload, ffmpeg, Whisper call shape, Gemini call shape, research, search, chat, auth) with mock AI servers; the web UI in a real browser (light and dark, no console errors); the Kotlin sources type-check against the Android SDK. **Not** testable here: the real Gemini/Groq/Instagram responses, and running the APK on a phone. If the Actions build fails, open the failed step and send me the red error text.

## Models
`gemini-3.8-flash` is the default for text, vision and web research (change with `GEMINI_MODEL`, `GEMINI_VISION_MODEL`). Speech: `whisper-large-v3-turbo` (`GROQ_WHISPER_MODEL`).
