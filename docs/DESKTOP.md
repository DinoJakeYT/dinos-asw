# Raptor: desktop control and voice (Windows)

Raptor is Dinos ASW's desktop assistant. It has its own area in the sidebar, and its chats are listed only there.

An AI in Dinos ASW can see your screen and use the mouse and keyboard to do a task in the programs you have open. You can also talk to it while it works. Both are off until you switch them on, every time.

The AI never touches Windows itself. It asks for one step at a time; Dinos ASW checks the request, carries it out, takes a new screenshot and hands that back.

## Turn it on

1. Click **Raptor** in the sidebar and pick a model.
2. Click **Turn on Raptor** at the top, read what it says, and click **Turn it on**.
3. Type (or say) what you want done.

Dinos ASW stays where it is. Raptor brings the program it needs to the front, the same way you would.

## The badge and the pointer

While Raptor is on, a round badge sits at the top of your screen with what it is doing and a stop button. It can also put notes on your screen (labels, boxes, arrows) next to what it is explaining; they are part of no program, and it moves or erases them itself. Click the badge to talk or type to it without switching windows; Allow buttons appear under it. Raptor's orange pointer stays on screen the whole time, and what it says shows in a bubble beside it. The AI can't see or click either.

Raptor works with the pointer: keyboard shortcuts with Ctrl, Alt or the Windows key are refused, and in Raptor chats Claude can't run shell commands.

## Using your PC while it works

Raptor sends its clicks, drags, scrolling and typing straight to the program's window. Your mouse does not move and your keyboard stays yours. What it works on has to be visible on screen, so keep it uncovered, ideally on another monitor.

Some programs ignore input sent that way. Raptor sees that nothing changed and can try again with your real mouse, which it takes only after you have been still for two seconds, then puts back. Typing falls back the same way: whatever you type during that moment is held and then played into your own window. Moving, clicking or typing never pauses it. **Ctrl+Alt+Q** or the stop button stops it.

## Stop it

Any of these:

- **Ctrl+Alt+Q** (also turns the microphone off)
- The stop button on the badge, or **Raptor ON > Turn Raptor off**
- Say **"stop"** with the microphone on
- Close Dinos ASW

**Pause** holds it, and **Resume** carries on. Every one of these lets go of any key or mouse button the AI was holding, and so does the end of each reply, a crash, or a lost connection to the helper. A held key is let go after 10 seconds anyway.

## What is sent, and to whom

**Screenshots of a whole display are sent to the provider of the model you picked**, including anything that happens to be visible: messages, names, documents. Close private things first. With a local model they stay on your PC. The providers that save conversations on your PC (Claude, Codex, Antigravity) keep the screenshots in those files too.

## Approvals

By default it asks before every mouse or keyboard action (moving the pointer included). You can tick **Only ask me before risky actions** when turning it on. It then asks when:

- the model says the step has consequences, or describes it with words like send, delete, buy, install or sign out
- the control under the pointer is labelled that way
- it acts in a terminal, the registry editor, system settings or a password manager
- it presses Enter, Delete, the Windows key, Alt+F4, Ctrl+W or Ctrl+S

This check can miss things (an icon-only Send button in a program that doesn't label it, for example). If something must not happen by mistake, leave "ask every time" on.

It also refuses, whatever the model says: acting on an old screenshot, points outside the picture, unknown keys, typing when a different window has come to the front, typing into a box Windows marks as a password, and anything aimed at Dinos ASW itself. It can send a few sure steps together (up to 8, all in the same window, each checked like any other), up to 200 actions per session.

Text on your screen is treated as information, not as orders, and the AI is told so. No AI is fully proof against a page written to trick it, which is another reason to keep approvals on.

## Voice

Click the **microphone** beside the message box. Click it again to mute or stop listening, or use the badge. While it listens you see a red microphone and a "Listening" line. Muting releases the microphone completely.

- "stop" or "cancel": stops desktop control and the AI's reply
- "pause", "resume"
- "mute", "stop listening"
- anything else: sent to the chat as your message. If the AI is working, what it is doing carries on and it reads the message at its next step. ChatGPT and Gemini can't be told mid-reply, so they drop what they are doing and are restarted with it.

Your speech is turned into words by Windows' own recognizer, on your PC. The sound is not sent anywhere; the words are sent to the model like a typed message.

Limits: it is noticeably less accurate than the best online services, it uses the first speech language Windows has installed, and it can't tell your voice from a video or a call on your speakers, so use a headset. Approvals can't be given by voice. Short or unclear sounds are ignored.

## Which AIs work

| Connection | Desktop control |
| --- | --- |
| Claude (subscription or API key) | Yes. Tried with Claude Haiku |
| ChatGPT / OpenAI (Codex) | Yes. Tried with the ChatGPT sign-in |
| Gemini subscription (Antigravity) | Yes. Tried |
| OpenRouter, Custom | If the model takes pictures and tool calls |
| Local (Ollama) | Only models Ollama lists as having vision. Not tried |
| Gemini API key (Gemini CLI) | No: it can't be given Dinos ASW's tools |

Whatever the table says, each model must first read a number off a test picture. One that can't is refused.

Only the chat's own AI gets desktop control: not team helpers or group-chat members, plugins, the phone page, overnight work or read-only chats. Changing the model switches it off.

## Other limits

- Windows only. Programs running as administrator ignore its input, and it can't see or use the lock screen or the admin (UAC) prompt.
- Screenshots are shrunk to 1568 pixels on the long side, so very small text may be hard for it to read. One display per picture; it can switch between them.
- Games that read the mouse directly may not respond.
- These checks cover the desktop tools. An AI in a **Full access** chat can also run commands, which they don't govern. Some AI tools also bring their own computer-control features (Codex has one); Dinos ASW tells the AI not to use them but can't switch them off. Use **Accept edits** or **Ask** permissions while using desktop control.

## Try it safely

`npm run demo:desktop` walks through a session against a pretend app, with no AI and no real input. `npm test` runs the checks. Setting the environment variable `DINOS_DESKTOP_SIMULATED=1` before starting Dinos ASW gives a real AI a pretend desktop instead of yours.

## Code

`lib/desktop/`: `bridge.cs` and `bridge.ps1` (Windows: screenshots, input, speech), `actions.mjs` (what may be asked and the risk check), `session.mjs` (the loop), `providers.mjs` (which connections can), `voice.mjs`, `app.mjs` (windows and wiring), `sim.mjs` (the pretend desktop).
