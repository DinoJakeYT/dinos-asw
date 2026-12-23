# Writing a Dinos ASW plugin

A plugin connects Dinos ASW to another application. It is a folder in the app's `plugins` folder
(Plugins tab > Open folder) holding two files:

```
my-plugin/
  plugin.json    { "name": "My plugin", "description": "What it does", "version": "1.0.0", "main": "index.mjs" }
  index.mjs      export default function activate(app) { ... }
```

Turn it on in the Plugins tab. After editing it, press **Reload**.

**Plugins are full programs with your user's access to this PC. Only turn on ones you trust.**

## The API

| Call | What it does |
|---|---|
| `app.registerTool({ name, description, parameters, readOnly, run })` | Gives the AIs a tool. `parameters` is a JSON schema of type `object`. `run(args, { chatId, cwd })` returns a string (or a value, sent as JSON). |
| `app.sendMessage({ text, chatId })` | Sends a message into a chat (a new chat without `chatId`). Returns `{ chatId }`. |
| `app.listChats()` | `[{ id, title, model, updatedAt }]` |
| `app.on('turn-start', fn)` | `fn({ chatId, title, text })` |
| `app.on('turn-end', fn)` | `fn({ chatId, title, reply })` |
| `app.onUnload(fn)` | Close servers, sockets and timers here. |
| `app.storageDir` | A folder for the plugin's own files. |
| `app.getSetting(key)` | A value the user typed in the Plugins tab. Declare the fields in `plugin.json`: `"settings": [{ "key": "token", "label": "Bot token", "secret": true }]`. Secrets are saved encrypted. |
| `app.status(text)` | A line shown on the plugin's card ("Connected as …"). |
| `app.log(...)` | Prints to the app's console. |

Anything Node.js can do is available: HTTP servers, WebSockets, named pipes, watching files, running programs.

## Permissions

- A tool with `readOnly: true` (it changes nothing) runs without asking.
- Other tools ask first in "Ask" and "Accept edits" chats, and are not offered in "Read only" chats.
- Messages sent by a plugin run **read only**, whatever the chat is set to. Another program can ask questions,
  but it can't make an AI change files or run commands by itself.

## Which AIs get plugin tools

Claude, ChatGPT and Gemini (subscription), including OpenRouter and custom providers, which run through
Claude's engine, and local models. The Gemini API-key engine doesn't get them.

## Built-in plugins

Blender, Godot and a Discord bot come with the app, turned off. To change one, copy its folder from the
app's `templates/builtin-plugins` into your `plugins` folder under the same name.

## Sharing

**Plugins tab > Import a plugin** copies a plugin folder in. A plugin an AI writes in a chat's project
folder shows there with an Install button. Either way it arrives turned off: read it before turning it on.

## Example

**Plugins tab > Add the example** installs `local-bridge`: a small server on `127.0.0.1` that other
programs can send messages to, an `outbox.jsonl` they can read replies from, and a `notify` tool for the AIs.
