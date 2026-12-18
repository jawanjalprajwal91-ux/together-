# TOGETHER — How to Run 100% Without Your Laptop (24/7 Cloud Hosting)

If you want both **Android phones** to chat, voice-call, and watch movies together anytime **even when your laptop is completely shut down**, put the lightweight server onto free cloud hosting once (takes ~3 minutes):

## Step 1: Upload `together` to GitHub (Free)
1. Go to https://github.com and create a new **Private** repository named `together`.
2. Open Command Prompt in `C:\Users\user\.gemini\antigravity\scratch\together` and run:
   ```cmd
   git init
   git add .
   git commit -m "TOGETHER app"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/together.git
   git push -u origin main
   ```

## Step 2: Deploy 1-Click on Render (Free)
1. Go to https://render.com and sign in with GitHub.
2. Click **New +** → **Blueprint** → select your `together` repository.
3. Render automatically reads `render.yaml` and builds your permanent HTTPS server (example: `https://together-app.onrender.com`).

## Step 3: Put That URL Into Your Phone App Once
1. Install `TOGETHER-Android.apk` on both phones.
2. On the login screen, tap **Server Connection Settings** and enter `https://together-app.onrender.com`.
3. From now on, **no laptop is needed**—chat, audio-only mic, Movie Room, built-in Android LibVLC player, and Memories work directly from your phones!
