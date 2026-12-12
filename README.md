# GymCoach 💪

A private Android fitness app built for one person. It handles:

- **Personal plan**: calories, protein, carbs, fat, fibre, sugar, sodium, water and step targets, calculated from your body, your goal and your pace.
- **Food logging**: take a photo or describe the meal, and AI (Gemini or Claude) estimates the nutrition. You can edit every number before saving. Recent foods can be re-added with one tap.
- **Daily adaptation**: if you over-eat, under-eat, or miss your protein, fibre, water or step targets, the next day's targets change and the app explains why. Weekly weigh-ins adjust the base calories to match your real weight trend.
- **Workouts**: a weekly split based on your equipment, injuries and available time. You can switch any day to *Kettlebell full body*, bodyweight, dumbbell, gym, HIIT, mobility or rest, or ask the AI for a custom session. The next day works around the muscles you trained. Missed sessions move forward. Each exercise has set tracking, a rest timer and progressive-overload hints.
- **Steps**: the phone's hardware step counter, saved in the background every 15 min. Shows 14-day history, distance and calories, and you can add steps manually.
- **Progress**: weight chart, BMI, ETA to goal, waist and sleep logs, and an AI coach chat.
- **Privacy**: all data stays on the phone. You can export a backup to Downloads and import it again.

## Install
Every push to `main` builds an APK with GitHub Actions. On your phone, open **Releases** → latest → download `GymCoach-v1.0.N.apk` → install (allow "install unknown apps" for your browser once). New versions install over the old one and keep your data.

## AI key
- Gemini (free tier): https://aistudio.google.com → *Get API key*
- Claude: https://console.anthropic.com → *API keys*

Paste the key in the app under **Me → AI settings**. It is stored only on the phone.

## Structure
- `app/src/main/assets/www/`: the app UI (`app.js`), the plan, adaptation and workout logic (`engine.js`) and the AI calls (`ai.js`)
- `app/src/main/java/.../MainActivity.java`: WebView shell plus the native bridge (camera, gallery, HTTP, step sensor, backup files)
- `StepStore.java` / `StepJobService.java`: background step counting

The signing key in `keystore/` exists only so updates install over each other. This is a personal app, so don't reuse that key for anything published.

Not medical advice.
