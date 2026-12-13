# Christmas Faculty Grid Challenge

A faculty photo guessing game for CHRIST (Deemed to be University), Bangalore Yeshwanthpur Campus.
Designed by Dr. Smruti Dilip Dabhole and Mayankraj Gupta (4BCA)

## Note for whoever deploys this

This is **one Node.js server that keeps the live game in memory**. Deploy it on a host that runs one
always-on server: **Render** (settings already in `render.yaml`), Railway, or any VPS.
**Do not deploy it on Vercel or Netlify Functions:** they run many short-lived serverless copies that do not share
memory, so players, timers and scores would get mixed up or lost.
Run `npm test` before deploying. It checks name matching and simulates 300 players.

## How the game works

- Faculty scan the QR code on the big screen, enter their **name** and **school**, and play on their phones.
- Each player gets **15 photos** picked at random (in a random order) from the photo pool.
- Every photo is hidden under a **5 × 5 grid** (change `gridSize` in `game-data/config.json` to 4 or 6). Players may flip **up to 3 tiles**:
  1st flip is free, 2nd flip −10, 3rd flip −10.
- **One answer per photo**, typed. **60 seconds** per photo.
- Points per photo: correct with 1 tile = **100**, 2 tiles = **90**, 3 tiles = **80**. Wrong or no answer = **0**.
- Ties are broken by total time taken (faster wins).
- The big screen shows the live Top 10 (name and school as typed) and live highlights.
  When the host ends the game it shows the podium and a gallery of all faculty in the game.

### Accepted answers

Any case (`joby`, `JOBY`, `jOBY tHOMAS`), with or without titles (Dr, Fr, Father, Sir, Madam, Miss, Ma'am, Achan…),
first name alone, full name, any word order, initials optional, and small spelling slips (`Lijy` for Liji).
Examples for Dr Joby Thomas: `Joby`, `Joby sir`, `Dr Joby`, `Dr Joby Thomas`, `Thomas Joby`, `jobythomas`.
A surname shared by two people in the game (e.g. "Thomas") does not count on its own.
Extra nicknames can be added in `game-data/faculty.json` (`alsoAccept`).

## Three pages

| Page | Who opens it | What it does |
|---|---|---|
| `/` | Faculty phones | Join and play |
| `/screen` | Laptop on the big screen | QR code, live leaderboard, final podium |
| `/host` | Organiser (PIN) | Start game, End game, remove players, download results, reset |

Default host PIN: **2512** (change it with the `HOST_PIN` setting on Render).

## Deploy on Render (one time, about 15 minutes)

1. **Put the code on GitHub**
   - Sign in at https://github.com (create a free account if needed).
   - Click **+ → New repository**, name it `faculty-grid-challenge`, choose **Private**, click **Create repository**.
   - On the new page click **uploading an existing file**, then drag in **everything inside this folder**
     (the `public`, `lib`, `game-data`, `tests`, `tools` folders and the files `server.js`, `package.json`,
     `package-lock.json`, `render.yaml`, `README.md`, `.gitignore`). Do not upload `node_modules`.
   - Click **Commit changes**.
2. **Create the web service on Render**
   - Go to https://render.com and click **Get Started** → **Sign in with GitHub**.
   - Click **New + → Blueprint**, pick the `faculty-grid-challenge` repository and click **Apply**.
     (Render reads `render.yaml` and fills in everything.)
   - If asked for **HOST_PIN**, type the PIN you want for the host page.
3. **Wait about 3–5 minutes** for the build. Render shows your link, for example
   `https://faculty-grid-challenge.onrender.com`.
4. Open `…onrender.com/screen` on the projector laptop and `…onrender.com/host` on your laptop or phone.

> **Free plan note:** Render's free plan sleeps after 15 minutes without visitors and takes about a minute to wake.
> Open the `/screen` page 5 minutes before the event. For the event day itself, switching the service to the
> **Starter** plan (Settings → Instance type) avoids sleeping and gives more capacity; you can switch back afterwards.

## Run on a laptop instead (for a quick demo)

Install Node.js 18+ from https://nodejs.org, then in this folder:

```
npm install
npm start
```

Open http://localhost:3000/screen. Phones on the **same Wi-Fi** can join at `http://<laptop-IP>:3000`
(campus Wi-Fi sometimes blocks phone-to-laptop connections, so Render is more reliable for the real event).

## Changing photos

- Put photos in `game-data/photos`. The **file name is the faculty name** (e.g. `Dr Joby Thomas.jpg`).
- Square, head-and-shoulders photos look best. `tools/crop_faces.py` can auto-crop a folder of photos
  (needs Python with Pillow and OpenCV).
- Optional: add nicknames or a different display name in `game-data/faculty.json`.
- Game settings (photos per player, seconds, flips, points) are in `game-data/config.json`.

## Running a session

0. Open `/host` first. If a red **"Continued a previous game"** box appears, it is an earlier test game:
   type RESET and press **Reset game**. (A restart during the event keeps everyone's scores; saved games older than
   3 hours, or made with different photos, are discarded automatically.)
1. Open `/screen` on the projector. Faculty scan the QR code and join.
2. On `/host`, press **Start game**. Everyone's photos begin.
3. After about 15 minutes, press **End game & show results**. The podium and gallery appear on the big screen.
4. **Download results (CSV)** for records. **Reset** clears everything for another session.

## Tests

```
npm test
```
Checks the name matching (77 cases), simulates 300 players playing a full game, and checks restart safety.
