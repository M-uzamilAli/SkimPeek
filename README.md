<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/skimpeek-logo-dark.svg">
    <img src="docs/brand/skimpeek-logo-light.svg" width="320" alt="SkimPeek">
  </picture>
</p>

<p align="center"><b>Skim your day. Peek at what's waiting on you.</b></p>

SkimPeek (formerly *Sticky Todo*) is a small sticky note that sits on your desktop and
answers one question: *what do I need to do, and what's waiting on me?* Your own tasks,
your **ClickUp** assignments, your **Google Classroom** work and your **GitHub** pull
requests, in one little window.

<p align="center">
  <img src="docs/screenshots/today.png" width="300" alt="Today's tasks grouped into Overdue and Today, each with its time and status">
  &nbsp;&nbsp;
  <img src="docs/screenshots/today-light.png" width="300" alt="The same list in the yellow sticky-note theme">
</p>

<p align="center">
  <a href="https://github.com/M-uzamilAli/Sticky-Todo-Desktop-App/releases/latest"><b>⬇ Download for Windows</b></a>
  &nbsp;·&nbsp; free &nbsp;·&nbsp; lives in your system tray
</p>

---

## Why it exists

Every morning I'd scribble what I needed to chase on a desktop sticky note, and within
a day it was an unreadable pile: no order, no deadlines. Worse, the things that really
drove my day lived elsewhere, in **ClickUp** and in **pull requests and review comments
on GitHub**. Checking them meant opening tabs and losing focus.

Full task managers are built for planning sprints. I didn't want to *manage* tasks; I
wanted to **glance** and know what's next. So SkimPeek stays small: one look, and I
know what's overdue, what's due today, and whether anyone is waiting on me. That's the
name: **skim** the list, **peek** at what's waiting.

---

## What you get

### See your day at a glance
Tasks sort themselves into **Overdue, Today, This week and Later**. A strip at the top
counts what's urgent, and a click on it shows only those. Cards stay short: under
*Overdue* a card just says how late it is (`21h`), under *Today* just the time (`5:00 PM`).

### Add a task in two seconds
Type a title, pick **Today**, **Tomorrow**, a date or a time, and press Enter. Every task
gets a real deadline, and the app can remind you when one is due within the hour or overdue.

<p align="center"><img src="docs/screenshots/quick-add.png" width="300" alt="Quick add with Today, Tomorrow, Date and Time on one row"></p>

### Mark where things stand
Give any task or pull request your own status: **In progress, Next up, On hold, Waiting
on someone, Blocked**, or type your own. It's just for you, it stays on your PC, and it
disappears once the task is done.

<p align="center">
  <img src="docs/screenshots/task.png" width="300" alt="A task opened with its deadline, description and In progress status">
  &nbsp;&nbsp;
  <img src="docs/screenshots/status-picker.png" width="300" alt="Choosing a status from a short list or typing your own">
</p>

### One thing at a time
Press **Focus** on a task and everything else blurs away while a timer counts up.
**Done** finishes the task; **Esc** takes you back.

<p align="center"><img src="docs/screenshots/focus.png" width="300" alt="Focus mode: one task and a running timer"></p>

### Your pull requests, sorted by who acts next
Open **GitHub** from the ⋮ menu. Your PRs are grouped into **Needs you, Ready to merge,
Waiting on others** and **No action needed**, so the ones that need you are at the top.
Each one shows why it's there, which repo, and **which branch merges where**. Under
**For me** you see who said what in the latest comment, and can mark it read.

<p align="center">
  <img src="docs/screenshots/github.png" width="300" alt="Pull requests grouped into Needs you and Ready to merge, each with branch and target">
  &nbsp;&nbsp;
  <img src="docs/screenshots/github-for-me.png" width="300" alt="For me: latest comments with who said what">
</p>

### Filter without clutter
**Active** and **Done**, plus **Today** and **Week** toggles. A small funnel narrows to
your own tasks, ClickUp or Classroom.

<p align="center"><img src="docs/screenshots/filters.png" width="300" alt="Week and Classroom filters applied"></p>

### Small when you want it
**Compact view** strips everything but the list, at the smallest size.

<p align="center"><img src="docs/screenshots/compact.png" width="270" alt="Compact view: just the list"></p>

### Stays out of your way
- Pinned on top or tucked in the **system tray**; **Ctrl+Alt+T** shows and hides it
- Snaps to screen corners, remembers where you left it, starts with Windows if you like
- Light, dark or follow-the-system theme
- Light on your PC: about **130 MB** of memory
- Finished tasks **clean themselves up** after 14 days (or 7, 30, or never)

---

## Connect your tools

Everything below is optional. SkimPeek works on its own.

| Tool | What you get | How to connect |
|---|---|---|
| **ClickUp** | Tasks assigned to you, refreshed every 10 minutes. Mark them done here without touching ClickUp | In ClickUp: Settings → Apps → **Generate** an API token. Paste it in **Settings → ClickUp** |
| **Google Classroom** | Your assignments with due dates; turned-in work shows as done | **Settings → Google Classroom → Connect with Google** |
| **GitHub** | The pull request page and your latest comments | In GitHub: Settings → Developer settings → **Personal access token (classic)** with *repo* and *notifications*. Paste it in **Settings → GitHub** |

## Your data stays yours

- Your tasks, statuses and settings are saved **only on your PC**.
- Tokens are **encrypted** with Windows' own protection, never stored as plain text.
- The app only talks to the services you connect. It reads your own items, and the only
  thing it ever changes there is marking a GitHub comment read when you press ✓.

## Keyboard

| Key | Does |
|---|---|
| **Ctrl+Alt+T** | Show / hide the note |
| **Enter** | Add the task |
| **Esc** | Go back / close |
| **Ctrl+1 / Ctrl+2** | Active / Done |
| **Ctrl+Z** | Undo complete or delete |
| **Delete** | Delete the focused task |

---

## For developers

How to run it, build the installer, and how it's put together:
**[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)**.

## Author

Made by **Muzamil Ali**, AI Engineer & Full-Stack Developer and CS student at
FAST-NUCES Karachi.

- Website: https://muzamilali.online
- GitHub: https://github.com/M-uzamilAli
- LinkedIn: https://www.linkedin.com/in/muzamil-ali-b771aa356

## License

MIT
