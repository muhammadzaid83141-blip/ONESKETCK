# ONESKETCH

Real-time collaborative whiteboard and code canvas for everyone — draw, write, map, chat, talk and code together live.

**Live:** https://onesketch-app.vercel.app

## Features
- Rooms with 6-character join codes, live named cursors, presence avatars
- Draw: pen, highlighter, eraser, colours, sizes, undo, full screen
- Write: text, sticky notes, checklists, tables, code blocks
- Map: mind-map nodes with branch connectors, shapes, arrows, lines, stickers
- Templates: Mind map, Kanban, Flowchart, SWOT, Weekly planner, Brainstorm
- Live room chat with unread badge
- Voice mode: WebRTC group talk while drawing, mute/unmute, speaking rings
- Code Canvas: shared code/markdown files, live autosave, JavaScript Run, HTML/Markdown Preview
- Save & history: named versions, restore, PNG/PDF/JSON export, import, duplicate
- Login: Continue with Google (OAuth, no OTP) or email/password; guest join by room code
- Teams with invite codes, admin/member/viewer roles
- Room permissions: open, view-only, private — enforced server-side
- Powder blue + soft lavender white frosted-glass UI, simple, mobile-first, no lag local drawing

## Stack
Vanilla JS frontend (`index.html`, `style.css`, `app1.js`–`app4.js` loaded in order),
Vercel serverless API (`api/app.js`, `api/_lib.js`), private Vercel Blob store as database.
No build step. Deploy: Vercel project `onesketch-app`, region bom1, Blob store `onesketch-data`
(`BLOB_READ_WRITE_TOKEN` auto-set by Vercel when the store is connected).

## Google login setup
Set `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` in Vercel Project > Settings >
Environment Variables (Google Cloud Console OAuth web client; authorized redirect
URI exactly `https://onesketch-app.vercel.app/api/app?action=google-callback`),
then redeploy. Until keys exist, the Google button shows a setup-pending notice
and email/password + guest login keep working. No OTP login is used.
