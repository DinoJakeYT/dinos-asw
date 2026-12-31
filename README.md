# Dinos ASW (Dinos Agentic Swarm Worker)

Formerly Hatch. A Windows and Linux desktop app where AIs build things for you. Pick Claude, ChatGPT, Gemini, OpenRouter, any OpenAI-compatible API or a local model (Ollama), describe what you want, and watch it write the files, build them and test them in the chat's own project folder.

**[Download the latest version](https://github.com/DinoJakeYT/dinos-asw/releases/latest)** (Windows 10/11 or Linux, 64-bit). The Windows installer and the Linux AppImage update themselves when a new version comes out.

## What it does

- **Any AI, one app.** Use your Claude Pro/Max, ChatGPT or Google AI Pro/Ultra (Gemini) plan by signing in, or API keys for Claude, OpenAI, Gemini, OpenRouter and custom providers. Each chat can use a different AI, and you can switch mid-chat.
- **Local models that actually build things.** Ollama models get Dinos ASW's own simple tool system (create files, edit, run, read, preview), step-by-step guides for C++/3D/web/Python projects, build checks, loop detection and starter templates, so even small models finish real projects.
- **Teams.** A lead AI plans and checks while helper AIs do the hands-on work, at the same time if you like. For example, Claude leads while a free local model writes and builds the code, which saves your Claude usage.
- **Several accounts.** Add a second Claude or ChatGPT subscription in Settings > Accounts; each signs in separately, shows its own limits, and they can work side by side in a team.
- **Agents.** Sub-agents that have done work (here, in Claude Code or in the Claude app) show up in the Agents tab. Save them, or make one your main AI with its memory intact. Pick several to make a team with no lead: call each by name, and they talk to each other when they need or want to. Every one keeps its own lasting memory file, so it survives a deleted chat or a cleared session.
- **Raptor, desktop control and voice (Windows).** Opt-in, in its own area: the AI sees your screen and works your mouse and keyboard one checked step at a time, with approvals, pause and stop, and you can talk to it while it works. See [docs/DESKTOP.md](docs/DESKTOP.md).
- **Plugins.** Connect Dinos ASW to other applications with small JavaScript plugins: see [docs/PLUGINS.md](docs/PLUGINS.md).
- **Watch it work.** Chat bubbles, live cards for every file it writes and command it runs, screenshots of what it built, and a "working now" bar showing what each AI is doing.
- **Music Studio.** Ask any AI, local models included, for a song. Watch the notes appear as it writes, play it and save it as a .wav. The Music tab keeps all your songs with a chat beside them; drag across a part you don't like, or pick an instrument, to have just that rebuilt.
- **Singing (optional).** Ask for vocals and the AI writes lyrics that are sung by [CHiAKi](https://chiaki.ch/en/character/chiaki), running on your PC (64-bit Windows or Linux). The first time, you choose to download the singer (about 600 MB) from its creator's [OpenUtau-Chiaki release](https://github.com/chiakich/OpenUtau-chiaki). It isn't part of this app and has its own terms: if you publish a song with singing, credit it as "Vocal: CHiAKi (DiffSinger)". Songs without lyrics don't use it.
- **Built-in plugins.** Blender (run scripts, render models), Godot (new projects, error checks) and your own Discord bot. Import other people's plugins, or ask an AI to write one.
- **Desktop notifications** when an AI finishes or needs your approval.
- **Agent map.** See team helpers, and Claude's sub-agents and background tasks, with what each is doing, how long it has run and what it used; stop one without stopping the rest.
- **Undo.** Dinos ASW saves the project before every message, so one click puts the files back.
- **Carry on at a limit.** When an AI runs out partway, the chat moves to another AI you're signed in to (your other account first) with a note of where things stood. It never switches to a paid API key; turn it off in Settings.
- **AI playtester** (Windows). The AI runs the game it built in an invisible window, holds keys, clicks, looks at the result and fixes what it finds, while you keep using your PC. Games that read input with GetAsyncKeyState, Raw Input or DirectInput ignore it.
- **Model face-off.** Give one request to up to four AIs, each in its own copy of the project. Play each version and keep the one you like (Undo works).
- **Studio.** A page of its own (sidebar): pick an AI, see it, and talk to it about its **Profile** (each model's name, avatar and thinking animation) or its **Look** (messages, command cards, code, your pictures, the message box, a wallpaper, sounds and its Raptor pointer). Nothing changes until you say Use this. Approval prompts stay as they are.
- **Play.** Run the program or page the AI just built from the top bar.
- **Send messages while it works.** They reach the AI at its next step without stopping it.
- **Use it from your phone.** Scan a QR code and your phone's browser shows your chats live. You can start chats, send messages, approve steps, stop and undo, through Tailscale or your own https address (a Cloudflare Tunnel, for example). Plain home Wi-Fi is a separate switch, off by default, because it is not encrypted.
- **Overnight work.** Let a local model keep building and improving a project for hours, with checkpoints after every working build and a report in the morning.
- **Skills.** Import skills (SKILL.md) from GitHub or a folder, write your own, or approve the ones an AI proposes. Every AI gets them.
- **Usage tracking.** Plan limits and API costs per AI, with optional monthly budgets.
- **Local model manager.** Download and delete Ollama models, and see which ones fit your graphics card.
- **Instructions and memory** shared by every AI, and chat groups, hiding and renaming.

## What you need

Dinos ASW itself is all you need to chat. Depending on what you use:

| For | Install |
|---|---|
| Claude with your Pro/Max plan | Nothing: sign in from Dinos ASW |
| ChatGPT with your Plus/Pro plan | Nothing: sign in from Dinos ASW |
| Gemini | [Node.js](https://nodejs.org) and a Gemini API key (free tier at aistudio.google.com) |
| Gemini (subscription) | The [Antigravity CLI](https://antigravity.google) (`agy`), installed separately, signed in with a Google AI Pro/Ultra plan |
| Local models | [Ollama](https://ollama.com), then download a model from Settings > Local models |
| C++ projects | Visual Studio 2022 with "Desktop development with C++" (the free Community edition is fine) |
| Local models running commands | [Git for Windows](https://git-scm.com) (its bash works best) |

## Linux

Download the `.AppImage` from the release, make it executable and run it:

```bash
chmod +x Dinos-ASW-*.AppImage
./Dinos-ASW-*.AppImage
```

There is also a `.tar.gz` that doesn't update itself. Saving API keys needs a system keyring (GNOME Keyring or KWallet). The Linux build is new and has a few gaps compared with Windows: the raylib install button, screenshots of program windows, and the Win32 C++ templates are Windows only.

## Run it from the source code

```bash
git clone https://github.com/DinoJakeYT/dinos-asw.git
cd dinos-asw
npm install
npm start
```

To get new changes later without installing anything, open **Settings > About**, press **Check now**, then **Update and restart**. It only updates when you ask, and it won't overwrite changes you've made to the code (`git pull` does the same by hand).

Your chats, settings and keys live in `%APPDATA%\Dinos ASW`, and projects in `Documents\Dinos ASW Projects` (on Linux, `~/.config/Dinos ASW`). If you used Hatch, its data is moved over the first time you start Dinos ASW, and an existing `Documents\Hatch Projects` folder stays in use. API keys are encrypted with your system's own protection (Electron safeStorage).

## Making a release

The Windows installer is built and published from your own PC with the GitHub CLI. Publishing the release then starts a GitHub Actions workflow that builds the Linux files and adds them to it:

```bash
npm version patch
npm run release
```

`npm version patch` (or `minor` / `major`) bumps the version, commits it and tags it. `npm run release` builds the installer, pushes the code and the tag, and creates the GitHub release with the installer and `latest.yml`, which installed copies of Dinos ASW check to update themselves. Add notes with `npm run release -- "What's new"`.

You need [Git](https://git-scm.com) and the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`) to the account that owns the repo. To build the installer without publishing it, run `npm run dist` (it ends up in `dist/`).

## How it's built

Electron, with no front-end framework. The main process (`main.mjs`) runs the chats; each AI has an engine in `engines/`:

- `claude.mjs`: the Claude Agent SDK, for Claude and any Anthropic-compatible endpoint.
- `codex.mjs`: the OpenAI Codex SDK, for ChatGPT and OpenAI.
- `gemini.mjs`: the Gemini CLI (API key).
- `agy.mjs`: the Antigravity CLI (Gemini subscription).
- `local.mjs`: Dinos ASW's own agent for Ollama models.

Teams, skills, Undo checkpoints, overnight work, usage tracking and the updater are in `lib/`, and the window is in `renderer/`.

## License

Dinos ASW is free software under the [GNU General Public License v3.0](LICENSE). Copyright (C) 2026 DinoJakeYT.

The installer includes third-party components under their own licenses: Electron, the Claude Agent SDK (Anthropic's terms), the OpenAI Codex CLI and the Gemini CLI (Apache 2.0), marked, DOMPurify and others listed in `package.json`. Dinos ASW is an independent project, not made by or affiliated with Anthropic, OpenAI, Google or Ollama.
