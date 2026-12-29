<p align="center">
  <img src="./docs/image/banner.en.png" alt="AI Pets Hub: AI characters that live on your desktop" width="880">
</p>

<h1 align="center">AI Pets Hub</h1>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a> | <strong>English</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0078D4?logo=windows&logoColor=white" alt="Platform: Windows" />
  <img src="https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white" alt="Electron 45" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <a href="https://github.com/JingXuan-Zun/AI-Pets-Hub-public/releases/latest"><img src="https://img.shields.io/github/v/release/JingXuan-Zun/AI-Pets-Hub-public?label=release&color=D4518E" alt="Latest release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-orange" alt="License: PolyForm Noncommercial 1.0.0" /></a>
</p>

<p align="center">
  <a href="https://github.com/JingXuan-Zun/AI-Pets-Hub-public/releases/latest"><strong>⬇️ Download for Windows</strong></a> ・
  <a href="#quick-start">🚀 Quick start</a> ・
  <a href="#features">✨ Features</a> ・
  <a href="#faq">❓ FAQ</a> ・
  <a href="#contact">💌 Community</a>
</p>

**AI Pets Hub is an AI companion platform for the Windows desktop: your characters live on your screen, talk to you, remember you, and — when you allow it — help you operate your computer.**

> Built with Electron, React, and TypeScript. Put 2D image / video, Live2D, or VRM / MMD / 3D characters on your desktop;
> give each one its own personality, model, voice, speaking speed, wake words, and memories, then chat one-on-one, in a group, or play out a story, with several conversations per character.
> Each has her own moods and concerns and decides when to come to you; memories are saved on their own by default, each with its source (or you can have every one asked first), and screen watching starts only with your consent.
> Chatting and getting things done share one conversation loop: say it, and she does it — asking you out loud before any step that changes something.

---

## ✨ At a Glance

- 🐾 **Desktop companions** — Characters stay on your desktop: drag them around, watch them idle, move, and change expressions; run several at once
- 🎭 **Characters you design** — Each character has its own name, personality, system prompt, knowledge base, look, and voice
- 💬 **Solo · group · story chat** — Talk with one character, let several chat together, or act out a story; you can even hand a task to another character by name
- 👥 **Many characters, each her own** — Each character can have her own model, voice, speech speed, memories and mood; in group chat they volunteer for tasks themselves
- 💭 **She has a mind of her own** — Each character has a mood and things on her mind, and decides when to wake, whether to come to you, whether to greet you at startup and whether to look something up online; when she has nothing to say she leaves you alone
- 🆕 **One character, several conversations** — Besides the main conversation, start a blank one or branch from any message; each keeps its own memories, and what a branch learns never flows back into the main one
- 🛠️ **Say it, she does it** — Opens apps, clicks buttons, types, tidies your desktop, moves windows; one card per task, and she asks out loud before changing anything
- 📋 **Reminders · to-dos · pomodoro** — Say it once and it's noted; she reminds you out loud when it's time
- 🗣️ **Settings by voice** — "Bigger text", "make yourself bigger", "read slower" — changes apply instantly
- 🎙️ **Characters with real voices** — GPT-SoVITS voices with swappable voice packs; say a wake word and just talk
- 🧠 **They remember you** — What is worth keeping is remembered on its own (on by default; you can have every one asked first), each with its source; every character shares what they know "about you"
- 🆕 **Memories that age and get corrected** — Every memory has a history; she asks how a plan went once its day has passed, holds old news loosely, and rewrites an old memory when you say otherwise; a knowledge-memory character's memories are a 3D brain you can click into
- 👀 **Life companion** — Only with your consent does a character look at what you're doing and check in on you; she watches videos and games with you; disconnect with one click
- 🆕 **She goes online to learn** — When she wakes up wanting to look something up online she asks you first, browses in her own browser once you agree, and tells you about it; you set the daily budget
- 📞 **Interactive dialogue** — Like a video call: the character appears in the chat window and talks with you face to face (preview)
- 📱 **Chat from your phone** — Connect QQ or WeChat to chat with her, send pictures, and get her voice replies on your phone; 🆕 while you're away from the computer, reminders, finished drawings and questions that need your OK reach you there
- 🆕 **Pictures** — "Send me a screenshot", "find a few pictures of Zhongli from Genshin", "send me that photo on my desktop" — in the chat and on your phone
- 🧩 **Plugin market** — Install from the online plugin market in one click; send her a plugin's GitHub link and she explains what it is and installs it only after you agree; nothing fits? Build one together
- 🌐 **Her own browser** — She browses, clicks, fills in forms and takes screenshots in her own browser with her own accounts, kept apart from yours
- 🔌 **Extensible** — MCP tool servers, ComfyUI image generation, SillyTavern presets; save several model setups and switch with one click
- 🔄 **Updates inside the app** — New versions download only what changed and apply after a restart; don't like a new version? Switch back to an earlier one
- 🔐 **Privacy first** — API keys are encrypted on your machine; chats and memories stay on your own computer

<a id="whats-new"></a>

### 🆕 What's new (v0.5.7)

- **Changes a few words of a file** — "Change party B in the contract", "set that day's lunch in the budget to 32": plain text, Word, Excel and PowerPoint. Only those words change; fonts, layout and formulas stay, and you see "before → after" first.
- **Opens a program even when its name was misheard** — She looks for the one that sounds like it among what is installed; one match opens, several are listed for you to choose.
- **Uninstalling a game means the game too** — Not only its launcher. She says what will be touched, asks about save files, and checks afterwards what is left on the disk.
- **She knows when to let go** — Once she has asked about something on her mind she drops it. Her spare time is her own: resting, her notebook, a look around the web.
- **No need to feed them on busy days** — A new switch stops hunger and tiredness for every character, and one button puts them all right.
- **A clearer memory workspace** — The list shows the category of each memory; the editor can be closed, and a double click on a memory opens it again.
- **Fixes** — "Open Steam" could start its uninstaller, installed programs went missing on a busy PC, and adding text to files in old encodings garbled it, among others.

The previous version (v0.5.6) let her handle much more of the computer, read PDF and Office files, "dream" to tidy her memories, and answer faster. Full notes on [Releases](https://github.com/JingXuan-Zun/AI-Pets-Hub-public/releases).

<details><summary>v0.5.6</summary>

- **Much more of the computer** — Volume (also of a single program), playback, brightness, do not disturb, locking, window snapping and always-on-top, screen recording, clipboard; battery, disk space and what is using memory; startup programs. One sentence each.
- **Finds and reads files** — What was just downloaded, files by the words inside them, archives, getting things back from the Recycle Bin; reads PDF, Word, Excel and PowerPoint, writes real Word and Excel files, and reads up to sixty thousand characters in one go.
- **Asks less, explains better** — Just looking no longer asks. Changes still do, and installing, uninstalling or emptying the bin asks every time. If a card is unclear, ask her about it out loud.
- **She "dreams"** — Once a day, when idle, she reads the chat back and tidies her memories: adds what was missed, corrects what was wrong, each with the original words. If you never told her something, she says so.
- **Faster** — The first word of small talk comes after about 0.8 s instead of 2; a character's own voice (GPT-SoVITS) is ready about three times faster.
- **Stricter screen watching** — She only sees the window in front, and stops the moment you disconnect.
- **Fixes** — Gemini did not work after updating inside the app, the one-click voice failed on fresh installs, two windows changing settings at once could lose one change, a failed step could be shown as done, among others.

</details>

<details><summary>v0.5.5</summary>

- **One character, several conversations** — A session column next to the character list: start blank or branch from a message; names become a summary of what was said. Each session keeps its own memories, and you can switch sessions from the phone too.
- **Every character her own** — Her own model (she tells you when it is down and the global one stands in), her own voice and her own speech speed.
- **Sounds more like her** — 13 tones of voice (happy, shy, worried, pouty…) with matching expressions; changing the speed no longer changes the voice; replays start sentence by sentence.
- **She decides** — Whether to greet you at startup follows her personality and mood; in group chat they volunteer for tasks.
- **Uses the computer without taking your mouse** — Buttons are pressed directly where possible; she can also unlock the locked screen for you (save the password and install the system helper in Settings).
- **Fixes** — Stories leaking into each other, unfinished tasks shown as done, "next Monday" dates, and an activity area that stayed two screens wide after unplugging a monitor, among others.

</details>

<details><summary>v0.5.4</summary>

- **She decides, code only backs her up** — Online learning no longer asks on a timer: when she wakes she decides by her own interests whether to go and what to look at. Her browser closes after use, and stays open when you need it (signing in, scanning a code, keeping a page).
- **Memories are remembered by default** — What she proposes to remember no longer needs a click each time; the memory check-up and deletion band clean up later.
- **She can shut down the computer** — "Shut down the PC", "shut down in half an hour", "restart", "put it to sleep"; shutdown and restart always ask on a card, and "don't" cancels.
- **She says plainly what she can't do** — For "from now on…" requests she first checks for a setting or tool; if there is none she says so and adds it to Settings → Check-up → missing abilities.
- **Fixes** — QQ no longer needs a manual "test connection" after logging in; no repeated lines on the phone; messages while you are away go to the app you used last; she no longer brings the same thing up in every reply when you don't answer.

</details>

---

## 🖼️ Preview

<p align="center">
  <img src="./docs/image/screenshot-preview-main.webp" alt="Three characters on the desktop (2D video, Live2D, MMD) next to the chat window" width="880">
</p>

<p align="center"><sub>Screenshots use demo characters. The built-in character Xiaoling works right after download; for other characters you bring your own models and voices. The app UI is in Chinese.</sub></p>

---

<a id="agent-loop"></a>

## ⚙️ The Agent Loop

> Chatting and getting things done share one conversation loop: the model calls tools directly, several per round if needed; desktop operations go through a purpose-built desktop agent loop.
> Source: [`src/agent/conversation/`](./src/agent/conversation/) (conversation loop and tools) · [`src/agent/loop/`](./src/agent/loop/) (desktop operations)

<p align="center">
  <img src="./docs/image/agent-loop.en.png" alt="Agent loop: observe, decide, act, verify" width="880">
</p>

The key difference from "have the model emit a list of commands and run them" is that **after every step it looks at the screen again to confirm the result you asked for actually appeared**. A launch command returning success does not prove the right window opened; a task only counts as done once it is verified.

<details>
<summary><b>Design details</b> (click to expand)</summary>

- **One loop, one decider** — Chat and tasks run through the same loop; the model picks the next step within a step and time budget, so multiple planners never fight each other.
- **One card per task** — Every step is written on the task card, and you can press "stop" at any time.
- **Asks out loud** — Before a step that changes something, the character asks in her own voice; just say "OK" or "no", or use the buttons on the card.
- **Tiered observation** — It looks the cheap way first (window list, UI Automation tree), falls back to region OCR, and only then to a vision model; on-screen elements get numbered marks so the model can point at them precisely.
- **Task-scoped approval** — Clicks and typing can continue once you approve the task; opening files or URLs, steps that name a file path, and local project actions ask for fresh approval every time.
- **Verify after acting** — After each action it observes again to confirm the target state; if not reached, it recovers by re-locating or trying another way.
- **Knows when to stop** — On login or captcha screens that shouldn't be automated, it stops and hands control back to you.
- 🆕 **Each tool says whether it worked** — A tool reports whether its step worked and whether to stop and ask you, instead of the loop guessing from the first words of its text; a step like "window not found" is never ticked off.
- 🆕 **Each tool says whether it can be undone** — Steps that cannot be taken back (sending, deleting, running commands, extension tools that don't say otherwise) are asked every time, even after "allow for today".
- 🆕 **A waiting confirmation is not interrupted** — While a card waits, nothing you say except a clear yes / no stops the task; she answers in between. "Yes / no" is understood the same way in the chat window, by voice, on WeChat and on QQ (common phrasings first, then the model).
- **Works with elevated windows** — For apps running as administrator (such as game launchers), clicks and typing go through a local helper authorized once per session, so the pet itself never needs to run as administrator.
- **Safety boundaries** — Tool output is treated as data, never as instructions; agent file tools stay away from credentials and app data; IPC is trusted only from the bundled app page.

See [How it works](./docs/project-overview.en.md#the-conversation-loop-chatting-and-doing-are-one-thing) for the conversation loop, confirmation rules and desktop actions in full.

</details>

---

<a id="quick-start"></a>

## 🚀 Quick Start

### Option 1: Download the installer (recommended) or the portable build

Open the [Releases page](https://github.com/JingXuan-Zun/AI-Pets-Hub-public/releases/latest) and pick one:

| Download | For | Notes |
|---|---|---|
| `AI-Pets-Hub-Setup-<version>.exe` (installer, recommended) | Most people | Install once, then it opens in two or three seconds; choose the folder, no admin rights needed; Start menu and desktop shortcuts, uninstall from Settings → Apps (your chats and characters are kept) |
| `AI-Pets-Hub-<version>.exe` (portable) | USB sticks, no install | Double-click and go; it unpacks itself on every start, so it opens more slowly (roughly 10–25 seconds) |

1. Run the download (the installer walks you through setup).
2. Fill in a model service as described in [First-run setup](#first-setup).
3. Later versions update inside the app under Settings → Overview → Current version, for both downloads.

Big files (voice environment, voice packs, imported models): the portable build keeps them next to its exe; the installed app keeps them in `AI Pets Hub Data` next to its install folder (updates and uninstalling leave it alone). Switching from portable to installed finds the voices you already set up.

> [!NOTE]
> The app is not yet code-signed, so Windows SmartScreen may show a warning. Make sure the file came from this repository's Releases page before running it; you can also check it against the published SHA-256 file.

### Option 2: Run from source

**Requirements:** Windows 10 / 11 64-bit, [Node.js](https://nodejs.org/) 20 LTS or newer, npm, Git.

```powershell
git clone https://github.com/JingXuan-Zun/AI-Pets-Hub-public.git
cd AI-Pets-Hub-public
npm ci
npm run desktop
```

`npm run desktop` builds the UI and then launches the Electron desktop app. For UI-only work, use `npm run dev`.

<details>
<summary><b>Common development commands</b> (click to expand)</summary>

```powershell
npm run lint            # TypeScript type check
npm run build           # Build the UI
npm run smoke:agent:p0  # Focused agent smoke checks
npm run dist:win        # Build the Windows distribution
```

There are also check scripts for Agent, Neural Persona, MCP, Skills, and the desktop runtime; see [`package.json`](./package.json) for names and arguments.

</details>

---

<a id="first-setup"></a>

## 🔑 First-run Setup

On first launch, **the default character Xiaoling walks you through setting up a model by voice and text**: she explains how to get an API key from the DeepSeek platform, and you can simply paste the key to her (she tries it right away and tells you if the key is wrong, the balance is empty, or the network is down). Once it works, she asks whether you'd like to hear what she can do.

To adjust things later, open the **Settings center**:

1. **🤖 Model service** (required): pick Gemini or any OpenAI-compatible API and enter the API key, base URL, and model name. Chat and the agent both depend on it.
2. **🎭 Characters**: name your character, write its personality and system prompt, and import 2D / Live2D / 3D models and motions.
3. **🔊 Voice** (optional): the computer's built-in voice is used by default; for Xiaoling's real voice, click "One-click install" in Settings → AI → Voice. You can also use the OpenAI / Gemini speech APIs or other GPT-SoVITS voice packs, and set wake words.
4. **👀 Life companion / 🛠️ Agent** (optional): enable as you like — screen watching and desktop actions always ask for your consent first.

> [!TIP]
> API keys are encrypted with the operating system and stored only on your machine, never in the repository or the build. If encryption is unavailable, saving is refused rather than falling back to plain text.

---

<a id="features"></a>

## ✨ Features

### 🐾 Desktop Companions

<p align="center">
  <img src="./docs/image/screenshot-desktop-pets.webp" alt="Live2D, 2D video, and MMD characters standing on the desktop together" width="760">
</p>

- **Many character formats** — 2D images / video, Live2D (PixiJS + Cubism), 3D models such as VRM / GLTF / GLB / FBX, **MMD (PMX / PMD) models with VMD motions**, plus a Unity runtime bridge.
- **Real physics** — MMD hair and skirts swing with the model's own rigid bodies and joints; drag a character and they sway along, then settle on their own.
- **Motion and expressions** — Idle, drag, click reactions, and emotional expressions are scheduled by one runtime; 2D video pets rotate through library folders and play clips matching the current emotion.
- **Several pets at once** — Place multiple characters on screen, each configured independently; drag them in settings to reorder, and hide or turn off any of them, the first one included.
- **Start with Windows** — One switch in settings and she is there when your computer starts.
- **Separate windows** — Pets, chat, and settings are independent windows that share one state.

### 🎨 Pink Glass Theme

<p align="center">
  <img src="./docs/image/screenshot-chat-settings.webp" alt="Chat window and settings center side by side" width="880">
</p>

A pink glass look across the chat window and settings center; the settings center has a live preview that frames 3D models automatically.

### 💬 Character Chat

- **Three modes** — Solo chat for one-on-one company; group chat where characters talk and reply to each other; story mode for playing out a scene.
- **Hand a task over by name** — While chatting with one character, say "have XX help me…" and another character takes over, answering under her own name and in her own voice.
- **They speak up when something is on their mind** — Each character has her own mood and things she keeps thinking about (say, the meeting you mentioned); once it builds up she brings that up, never in quiet hours, right after you spoke, or while you are away.
- **She plans her own day** — When to come and talk, when to stay quiet, when to write in her own notebook is up to her, by her persona.
- **Switching characters keeps the thread** — The new character speaks first and picks up what you were talking about, as if she had been there all along.
- **Family wording** — Characters whose persona makes them family say "our home"; a wording you corrected once is remembered for good.
- **Personality and knowledge** — Every character has its own name, personality, system prompt, knowledge base, and conversation context; SillyTavern presets can be imported and switched entry by entry.
- 🆕 **One character, several conversations** — A conversation column sits next to the character list: start a blank one or branch from any message; names turn into a summary of the content, or double-click to rename; each keeps its own memories, and switching lands on the latest message.
- 🆕 **Each character on her own model** — Give any character her own model connection, or leave her on the global one; if hers can't be reached she tells you and uses the global one for now.
- 🆕 **Her own startup greeting** — After startup each character decides from her personality and mood whether to say hello and what to say; the one you're already talking to doesn't cut in with a greeting.
- **Long chats without forgetting** — History stays on your machine, and very long conversations get automatic summaries.
- **Long chats that stay cheap** — Requests are laid out so the model service can reuse its cache (DeepSeek, measured: about 95% of each message billed at the cache price), so long conversations cost far less.
- **Your choice of model** — Gemini or any OpenAI-compatible API, with streaming replies and image input.

<p align="center">
  <img src="./docs/image/screenshot-group-chat.webp" alt="Group chat: three characters take turns and address each other" width="880">
</p>

### 🧠 Memory and Persona

<p align="center">
  <img src="./docs/image/memory-approval.en.png" alt="Memory approval: the character proposes, you decide" width="880">
</p>

- **Remembered on its own, or asked every time** — When something worth remembering comes up she saves it herself (on by default), and each memory shows whether it was saved automatically or approved by you; edit or delete anything on the memory page. Turn "auto-remember" off and she asks "should I remember that?" each time, for you to approve, edit, or reject. What you've turned down isn't proposed again.
- **Shared "about you" memory** — Tell one character "remember this" and every character knows; "forget it" asks to confirm before deleting.
- **Knowledge-memory persona** — Each character can switch between "persona prompt" and "knowledge-memory persona". A knowledge-memory character's memories are a 3D brain: grouped by topic into clusters you can click into, read and edit, with brightness and size you can adjust; memories are grouped by topic and can be deleted several at once; the list, editor and 3D view of the workbench can be resized and the view moved to the middle.
- **Growth** — Once enough approved memories have built up, she looks back for new likes, views or small habits (her character itself stays the same); each one needs your OK and appears in her "growth diary", where you can edit or delete it.
- 🆕 **Memories that age and get corrected** — Every memory has a history (when it was noted, how often it was corrected, how often you mentioned it). When a plan's day has passed she wants to ask how it went, and when you tell her the plan becomes its outcome; news like "busy lately with…" is held loosely once it is old; when you say the opposite of a memory she offers to rewrite it; memories not recalled for a long time slowly fade (never deleted on their own; permanent ones never fade); a growth whose evidence changed is flagged.
- 🆕 **Memory check-up** — "Check-up" at the top of the memory window lists the memories that may no longer be right: still right, make permanent, edit or delete, all in one place.
- 🆕 **A living brain** — Recently recalled memories glow softly in the 3D brain; things you often mention together get linked; she finds memories said in other words ("can't sleep" finds "insomnia", "kitty" finds "cat"); what you just said is still with her in the next sentence.
- **Groups and relationships** — Group memory, directed relationships between characters, and a social timeline lay the groundwork for characters living together.

<p align="center">
  <img src="./docs/image/screenshot-memory.webp" alt="Memory page: a proposal waiting for approval and what is already remembered" width="880">
</p>

### 🔊 Voice

- **Xiaoling's real voice in one click** — One button at the top of Settings → AI → Voice installs the local voice runtime and her voice, then switches to it. No Python on the computer? One is prepared automatically; with an NVIDIA card the accelerated build is installed, otherwise the CPU build.
- **A voice for every character** — GPT-SoVITS support: lite voice packs need only a few reference recordings, trained packs sound closer to the original; each character can have her own voice and her own speaking speed (or follow the global one).
- 🆕 **13 tones of voice** — Happy, shy, surprised, hopeful, tender, pouty, worried, sad, angry, serious, scared, sleepy and neutral, one per sentence, with matching Live2D expressions; a missing tone falls back to the closest one.
- 🆕 **Speed without a different voice** — Changing the speech speed only changes how fast she talks.
- **Many voice sources** — Browser speech, OpenAI / Gemini speech APIs, a local voice runtime, or GPT-SoVITS.
- **Hands-free conversation** — Just talk to your character; each one has its own wake words, matched by sound so misheard homophones still work.
- **Visible status** — Mic status appears under the character: "waiting for wake word" or "listening to you".
- 🆕 **Speakers aren't you** — Videos playing through the speakers, or a computer connected to a TV, are no longer taken for you talking.
- **Say yes to a memory** — In voice chat she asks out loud before remembering something; say "OK" and it is kept.
- **Smooth long replies** — Long replies are synthesized in complete sentence groups and played as they are ready.

See [`docs/voice-pack-format.md`](./docs/voice-pack-format.md) for the voice pack format.

<p align="center">
  <img src="./docs/image/screenshot-voice.webp" alt="Voice settings: playback source, recognition source, and live conversation" width="880">
</p>

### 👀 Life Companion

- **Asks before looking** — When a character wants to know what you're doing, it asks first; screen watching starts only after you agree.
- **Disconnect anytime** — A disconnect button sits under the pet, and saying no in chat disconnects immediately.
- **Speaks up when something's on her mind** — Each character has her own mood and things she keeps thinking about (seeded from her persona, changing as you talk). Only when something has built up does she come to you, and she talks about exactly that; otherwise she leaves you be. There are limits, and she stays quiet right after you spoke, in quiet hours, and while you're away.
- **Between characters** — In group chat, what's on each one's mind decides who wants to speak; relationship changes are decided by the characters themselves, by their personas; and you can turn on "characters share recent news" (off by default) so they know what the others are up to — what you say is never passed on.
- **Gaming buddy** — While you play, she glances at the game now and then and says a word at the right moment; how often is adjustable (Settings → Advanced → Game companion), and you can stop it anytime.
- **Watch videos together** — Say "watch a video with me": she watches the window you're watching and listens to the computer's sound, mostly quiet, saying a short line when something is worth it; "stop watching" stops at once. An unchanged picture is not looked at again.
- **Online learning** — No more timed asking: when she wakes she decides from her own interests whether to go and what to look at (not only her persona's hobbies — new fields, or following up on last time), and asks you before she goes. Once you agree she browses in her own browser, can watch videos muted, avoids sites that don't load and may bring other characters along; she tells you about it, on your phone if you're away. The home page has her online diary; it is a built-in plugin, can be turned on per character, and you set how much it may spend a day.

<p align="center">
  <img src="./docs/image/screenshot-screen-consent.webp" alt="Left: the character asks before looking; right: watching, with a disconnect button" width="680">
</p>

### 📞 Interactive Dialogue (preview)

- **Face to face** — Right-click the pet and choose "Interactive dialogue": the character appears in the chat window and talks to you like on a video call; that character steps off the desktop during the call and comes back when you hang up.
- **Tuned per character** — Settings → Advanced → Interactive dialogue: how big the character is, where it stands, and the size of the chat panel, with a live preview.
- **In progress** — Lip sync and expressions that follow what she says, and starting a call herself ("let's video chat").

### 🛠️ Say It, She Does It

<p align="center">
  <img src="./docs/image/screenshot-agent-panel.webp" alt="Task card with five steps and the result, followed by the character asking for permission" width="880">
</p>

- **Characters that can act** — Open apps, click buttons, type, press keys, open web pages, search the web, read and write files, check system info, and run commands; apps running as administrator work too (after a system prompt).
- 🆕 **Leaves your mouse alone** — Buttons she can press and boxes she can fill directly don't touch your mouse; when the real mouse is unavoidable she puts the pointer back afterwards, and waits while you're moving it.
- **Shut down · unlock the screen** — "Shut down the PC", "shut down in half an hour", "restart": shutdown and restart ask you with a card every time. On the lock screen, say "unlock it for me" and she does (the password is entered only in Settings and she never sees it; needs the system helper installed).
- **Desktop tidying** — Tidy just one screen and sort icons by file type, or move an icon to a named spot on a chosen screen ("bottom-right of the second screen").
- **Moving windows** — "Put Notepad in the bottom-right of the second screen" in one step, keeping the window size.
- **A process you can see** — One card per task shows each step as it happens; failed steps are marked, and she tries another way.
- **She stops and asks when stuck** — When an app wants a sign-in or activation, or several steps in a row fail, she stops, says where she is stuck and asks whether you handle it or she tries another way; a task you interrupt is marked "not finished", and she offers to pick it up again.
- **Tested** — 20 everyday tasks (chat, reminders, settings, Calculator and Notepad, moving windows, tidying the second screen, her browser, looking things up online, reading and writing files, plugins) all completed, including one-sentence tasks across 3–4 apps; using your own browser at the same time does not disturb her.
- **Permissions you control** — Read-only observation and actions that change things are handled separately; she asks before any change (or "allow for today"). Steps that cannot be taken back — sending, deleting, recalling, paying, running commands — and extension tools that don't say they can be undone are asked every time; you can press "stop" at any time.
- 🆕 **Talk about a confirmation** — Don't understand a card? Ask "what is this permission?" or "will it delete my files?" and she explains plainly; talking about something else or asking for something new doesn't interrupt the task — she answers, then reminds you which step is waiting. Casual answers work too ("go ahead", "not now").
- 🆕 **Pictures** — "Send me a screenshot" (all screens, or just the main / second one), "find a few pictures of Zhongli from Genshin" (she searches, downloads and checks each matches, with adult content strictly filtered), "send me that photo on my desktop"; pictures appear in the chat and on your phone when you chat from WeChat / QQ.
- 🆕 **Open files with any program** — "Open this sheet in WPS", "open this file in VS Code" — any installed program.
- **Works while chatting** — Slow jobs such as drawing or finding pictures online run in the background; she first says about how long, keeps chatting, then tells you when it's done and asks whether it's what you wanted; "stop drawing" stops it.
- **Firm limits** — Even through commands she cannot touch the app's own settings files, keys or browser login data; when a plugin fails to install she tells you why instead of editing configs herself.

See [The Agent Loop](#agent-loop) above for how it works.

### 📋 Reminders · To-dos · Pomodoro

- **Say it once** — "Remind me about the meeting at 3 pm", "add a to-do: weekly report", "start a pomodoro"; she reminds you out loud when it's time.
- **Tasks page** — The Tasks page in the chat hub shows reminders, to-dos, and the pomodoro together, the same data the conversation uses.

### 🗣️ Settings by Voice

- **Common settings in one sentence** — "Bigger text", "more transparent bubbles", "make yourself bigger", "stop wandering around", "read slower", "don't read the bracketed actions", "hide the activity area frame" — applied instantly.
- **Characters and data** — Create a pet, give a character another model, back up and restore data, all from chat (confirmed first; restoring backs up the current state automatically).

### 🔌 Extensions and Integrations

- **Plugin market** — Settings → Extensions → Plugin market: online plugins are public only after review, and you see the permissions before installing; each plugin can be turned on per character and has its own page and settings.
- **Install from a link** — Send her a plugin's GitHub link; she works out what it is (a skill, an MCP tool or a plugin package), what your computer needs and where it comes from, says it has not been reviewed, and **installs only after you agree** (asked every time).
- **Build plugins together** — Nothing in the market fits? Describe what you want and she writes a skill or a small tool and installs it; something another platform has (such as DeepSeek Harness) but you can't install here, she can rebuild our way — calls to web services become API plugins, with any key entered on the plugin page (she never sees it).
- **Official plugins** — The dev assistant, QQ, WeChat and ComfyUI aren't installed by default; when you need one she introduces it and walks you through the setup.
- **MCP** — Paste the config from a README into "Add MCP tool"; once added it gets a plain one-line description, she knows which tools are installed and what each does, and screenshots a tool returns appear in the chat.
- **Her own browser** — The app comes with a separate browser (its own data, not shared with your browser or accounts); with the chrome-devtools plugin she opens pages, clicks, fills in forms and takes screenshots there, without pulling the focus away from the window you are using. Click "Open her browser" on the plugin page and sign in her accounts.
- **QQ** — Connect QQ through NapCat (or another OneBot v11 tool) to chat on your phone, send pictures and voice messages; she replies with voice messages in her own voice.
- **WeChat** — Scan a QR code with phone WeChat (official ClawBot channel, no desktop WeChat needed); family members can each connect; her voice is sent as a short video.
- 🆕 **Reaches you when you're away** — When you leave the computer (no keyboard or mouse for ten minutes), what she says, reminders, finished drawings and questions that need your OK go to WeChat (QQ if WeChat is off); something you asked for from your phone keeps reporting there until it's done. Confirmations on the phone are asked and answered in her own words.
- **ComfyUI image generation** — Connect your own ComfyUI (another computer on your network works too), say "draw…" and she writes the prompt and draws in the background; the image appears in the chat and on QQ / WeChat; with the sync extension, settings you change in ComfyUI are picked up automatically.
- **Model setups** — Save several model setups (OpenAI-compatible / Gemini) and switch with one click when one has trouble, or just tell her "switch to the backup model".
- **Dev assistant** — Hand coding work (fix a bug, add a feature, build a plugin) to Claude Code or a compatible coding model; she tells you the result when it is done, and you choose which project folders it may change.
- **Skills** — Import skill instructions the character can draw on during a conversation.
- **Persona sharing** — Import or share reusable persona presets.
- **Small helpers** — Weather, and a look at a project folder on your computer (what it is, how to start it) with starting it for you.
- **More runtimes** — Unity Bridge and DeepSeek Harness Bridge.

### 🔄 Updates

- **Update inside the app** — Settings → Overview → click "Current version" to see every version and its notes, and pick one; by default new versions download in the background and you are asked before restarting.
- **Only what changed** — Usually a few MB instead of the whole program; versions that change the foundation (Electron or dependencies) download the new program inside the app too: the portable build switches to the new exe on restart and removes the old one (from v0.4.4); the installed app installs it quietly on restart and opens again (from v0.5.0).
- **Switch back** — Don't like a new version? Go back to an earlier one or to the version your download came with.
- **Safe if something breaks** — The version list is signed and every file is checked; a version that fails to start rolls back to the last one that worked, and you are told.
- Available from **v0.4.0**: if you are on v0.3.x, download the full v0.4.0 once.
- **Export diagnostics** — If something goes wrong, click "Export diagnostics" in the same place and send the text file to whoever helps you: versions, a settings summary and recent runtime logs, without chat text or keys.

---

<a id="faq"></a>

## ❓ FAQ

<details>
<summary><b>Does it cost money?</b></summary>

The app is free for non-commercial use. Chatting and tasks use your own model service, billed by that provider. OpenAI-compatible services such as DeepSeek are inexpensive, and long chats reuse the provider's cache where possible.
</details>

<details>
<summary><b>Do I need a GPU?</b></summary>

Not for chat, tasks or memory. Local GPT-SoVITS character voices work best with an NVIDIA GPU; without one, start with the browser voice or an online voice service.
</details>

<details>
<summary><b>Where do the character models come from?</b></summary>

You bring your own: 2D images / videos, Live2D, VRM, or MMD (PMX + VMD). Make sure you have the right to use them. The screenshots use demo characters.
</details>

<details>
<summary><b>Where is my data stored?</b></summary>

Chats, memories, character settings and configuration stay on your computer; API keys are encrypted by the system and never go into the repository or the build.
</details>

<details>
<summary><b>How do I update, and can I go back?</b></summary>

Settings → Overview → click "Current version": every version with its notes, pick one to switch, including older ones (from v0.4.0).
</details>

<details>
<summary><b>Windows says it protected my PC. What now?</b></summary>

The app is not code-signed yet, so SmartScreen warns about it. Make sure the file comes from this repository's Releases page (compare the SHA-256 there), then choose "More info → Run anyway".
</details>

<details>
<summary><b>How do I report a problem?</b></summary>

Settings → Overview → Current version → **Export diagnostics**, then send the text file to the QQ group or [Issues](https://github.com/JingXuan-Zun/AI-Pets-Hub-public/issues); it contains no chat text and no keys.
</details>

---

## 🔐 Privacy and Security

- **Your data stays local** — Chat history, memories, character settings, and configuration are stored on your computer.
- **Encrypted credentials** — Model, search, and voice API keys are encrypted with Electron `safeStorage`; requests with saved model keys are made by the main process and the keys are not sent back to the UI.
- **New address, new key** — Changing a compatible API base URL requires re-entering the key, so a saved key is never forwarded to a new address.
- **You decide** — Screen watching, opening files and URLs, and local project actions all need your consent first.
- **What leaves your computer** — The conversation, the persona and related memories go to the model service you chose; with screen watching on, pictures go to your vision model: a model on this computer or your home network keeps them inside, a cloud model hands them to that provider (the switch in Settings says which).

<details>
<summary><b>More security details</b> (click to expand)</summary>

- Browser dev mode never writes API keys to `localStorage`; you re-enter them after reopening.
- Legacy desktop storage copies have credential fields cleared after a successful secure save or migration.
- Some request paths for search and voice credentials have not yet moved to the main process.
- Encrypted configuration is not a cross-device key backup.
- Please report security issues through GitHub private vulnerability reporting and avoid publishing exploitable details before a fix.

</details>

---

## 📊 Project Status

The project is still under active development: chat, memory, voice, getting things done, and phone connections are ready for daily use; parts marked "Preview" are still being polished.

What she can and can't do, when she asks you, and what data leaves your computer: see the [capability notes](./docs/starter/about-ai-pets-hub.md) (in Chinese; the starter Xiaoling answers questions from them).

| Module | Status | Notes |
| --- | :---: | --- |
| Desktop companions and windows | ✅ Ready | Pets, chat, and settings run independently and share state |
| Character chat (solo / group / story) | ✅ Ready | Requires your own model service; each character can use her own model and have several conversations |
| Say it, she does it (conversation agent) | ✅ Ready | 20 everyday tasks tested, all completed, including tasks across several apps; leaves your mouse alone where it can; she stops and asks when an app needs a sign-in or activation |
| Reminders / to-dos / pomodoro | ✅ Ready | Data stays on your machine |
| Memory and "about you" memory | ✅ Ready | Remembered on its own by default, each with its source; can be set to ask you every time |
| Knowledge-memory persona (3D memory brain) | ✅ Ready | Memory lifecycle (history, ageing, corrections, fading, check-up) and the living brain (links, other wordings) are in; the persona prompt is still the default, switchable per character |
| Online learning | ✅ Ready | Built-in plugin; she decides whether to go and what to read, and asks you first; daily budget set by you |
| Pictures (screenshot / web / file) | ✅ Ready | Finding pictures online takes half a minute to a minute, in the background |
| Watch videos together | 🧪 Preview | Needs visual recognition on; hearing the sound needs local speech recognition |
| First-run guide (Xiaoling) | ✅ Ready | Xiaoling sets up the model with you on first launch |
| Voice and wake words | ✅ Ready | Xiaoling's real voice installs in one click (a few GB to download; faster with a GPU); 13 tones, and each character can have her own speed |
| Life companion / gaming buddy | 🧪 Preview | Screen watching needs your consent and can be disconnected anytime; very small numbers in games can be misread |
| Interactive dialogue (video call) | 🧪 Preview | The character talks with you in the chat window; lip sync and expressions are in progress |
| 2D / Live2D / VRM / MMD characters | ⚙️ Needs assets | Runtimes are ready; bring your own models and motions |
| Plugin market / install from a link | ✅ Ready | Skills, MCP tools, plugin packages; GitHub plugins install only after you agree |
| QQ / WeChat | ✅ Ready | QQ through NapCat or another OneBot tool; WeChat uses the official ClawBot channel, voice is sent as a short video; reaches your phone when you're away |
| Her own browser (chrome-devtools) | ✅ Ready | Needs Node.js and Chrome; you sign in her accounts |
| ComfyUI image generation | ✅ Ready | Tested with a real ComfyUI on another computer; workflows differ, some need the prompt box picked by hand |
| In-app updates | ✅ Ready | From v0.4.0 |
| Other MCP tools | 🧪 Preview | Third-party compatibility varies |
| Unity Bridge / DeepSeek Harness | ⚙️ Needs setup | Require their external runtimes |

<details>
<summary><b>Known issues and focus areas</b> (click to expand)</summary>

**Known issues**

- English app names spoken aloud are often misrecognized; Chinese names work better.

**Focus areas**

- A voice of her own for every character (finishing the existing characters first).
- How she starts a conversation: where topics come from, and when speaking up feels natural.
- Game companion: starting with Don't Starve Together — first watching you play, later playing alongside you in the game.
- Steadier long tasks: picking up where she left off, with a spending cap.
- Interactive dialogue, next step: lip sync and expressions that follow what she says, and her suggesting a call herself.
- Browse and install DeepSeek Harness plugins right in the plugin market (its server side isn't live yet, so the tab is hidden in this version; having her rebuild one our way already works).

</details>

---

## 🧱 Tech Stack

<p align="center">
  <img src="./docs/image/architecture.en.png" alt="Architecture" width="880">
</p>

| Layer | Technology |
| --- | --- |
| Desktop host | Electron 37 · Electron Builder |
| UI | React 19 · TypeScript 5.8 · Vite 6 |
| 2D / Live2D | PixiJS 6 · `pixi-live2d-display` · Cubism Core |
| 3D | Three.js · React Three Fiber · `@pixiv/three-vrm` · MMD (PMX/VMD) with ammo.js physics |
| AI | Gemini · OpenAI-compatible APIs · in-house agent and MCP runtime |
| Voice | GPT-SoVITS · browser speech · OpenAI / Gemini speech APIs |

<details>
<summary><b>Project structure</b> (click to expand)</summary>

```text
electron/                 Electron main-process services and desktop integration
src/agent/                Agent sessions, planning, tools, execution, verification
src/agent/conversation/   The conversation loop: chat, tools, task cards, spoken approval
src/agent/loop/           Desktop operations: observe → act → verify
src/platform-capabilities/ Settings, characters, and data the character can change by voice
src/productivity/         Reminders, to-dos, and pomodoro
src/plugins/              Plugin system: market, install from a link, MCP, her browser
src/qq-bridge/ · src/weixin-bridge/  Phone QQ / WeChat connections
src/appUpdate/            In-app updates (main-process side in electron/appUpdate*.cjs)
src/pet-runtime/          2D / Live2D / VRM / MMD character runtimes
src/neural-memory/        Memory proposals, approval, and the memory workspace
src/character-graph/      Character graph and Neural Persona
src/life-companion/       Life companion
src/voice/                Speech synthesis, recognition, and wake words
src/social-group/         Group interaction
docs/                     Project overview, voice pack format, maintenance notes
scripts/                  Checks, builds, and maintenance scripts
services/plugin-market/   Cloudflare Worker for the plugin market and updates
```

This is a map of entry points; see [How it works](./docs/project-overview.en.md) for how each part works.

</details>

---

## ⚠️ Disclaimer

- This project ships no AI models, voice models, or character assets; you provide your own and make sure you have the rights to use them.
- When using third-party model services, follow their terms; any charges are between you and the provider.
- The desktop agent operates your computer after you approve it. Use it for tasks you trust and pay attention to each confirmation prompt.
- The project is provided as is, without liability for any loss arising from its use.

---

## 📄 License

Project source code is licensed under the [PolyForm Noncommercial License 1.0.0](./LICENSE) (source-available, noncommercial).

| Use | Allowed? |
| --- | --- |
| Personal study, research, and private use | ✅ Free |
| Modifying the source and making your own version | ✅ Free (noncommercial) |
| Noncommercial sharing and redistribution | ✅ Free, with the license and copyright notices |
| Use by schools, charities, and public research organizations | ✅ Free |
| Commercial use (selling, paid services, company business use, ad revenue, bundling into commercial products, etc.) | ❌ Requires a separate commercial license |

**Commercial licensing:** contact us in QQ group **1082932504**.

This table is a summary for convenience; the [LICENSE](./LICENSE) text governs.

- Versions released before v0.2.0 (v0.1.0) were published under Apache-2.0, and that grant is unaffected by this change.
- The character illustration in the application icons is creator-owned and **excluded from the source license**. See [ASSET_LICENSES.md](./ASSET_LICENSES.md).
- Third-party dependencies and user-provided character models, animation, audio, and other assets remain subject to their own licenses; see [PUBLIC_EXPORT.md](./PUBLIC_EXPORT.md) for the scope of this public repository.

---

## 🤝 Contributing

Issues and pull requests are welcome! For larger changes, please open an issue to discuss first. When reporting a problem, please include:

- Diagnostics: Settings → Overview → Current version → **Export diagnostics** (versions, system and recent logs, with chat text and keys already removed)
- Steps to reproduce, expected result, and actual result
- Screenshots (**cover API keys and chat content first**)
- For agent issues, the task description and the steps shown in the run panel

Please read the [privacy checklist](./docs/PUBLIC_PRIVACY_WORKFLOW.md) before contributing.

---

<a id="contact"></a>

## 💌 Community and Support

- 💬 **QQ group: 1082932504** (questions, feedback, and commercial licensing)
- 🐛 **Bug reports:** [GitHub Issues](https://github.com/JingXuan-Zun/AI-Pets-Hub-public/issues)

If this project makes your desktop a little warmer, a ⭐ Star means a lot to us!
