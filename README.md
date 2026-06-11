# Persona Simulator 🎭

Pitch your business idea to **100 AI personas** and see who would buy, who would ignore it, and why.

```
Idea: "A collapsible silicone cup for 12.99€"
100 personas responded (92s)
============================================================
✅ Would buy      34 (34.0%)  ██████████████
❌ Would ignore   57 (57.0%)  ███████████████████████
🤔 Skeptical       9 ( 9.0%)  ████
============================================================

Top objections:
  - The price is reasonable, but I'd want to check the silicone
    quality in a store before buying...
  - At 12.99€ it's a bit pricey when a regular cup works fine...

Top buying reasons:
  - As a nurse working long shifts, a compact dishwasher-safe cup
    is practical for staying hydrated at work...
```

## Why?

Real market validation is slow and expensive. This won't replace it — but it gives you
**honest, diverse first reactions in 90 seconds** before you invest weeks into an idea.
The personas are psychologically grounded (Big Five / OCEAN personality model) and span
all ages, incomes, countries and jobs. Most of them will ignore your idea — just like
real people do.

## Quick Start

```bash
git clone https://github.com/YOUR_USERNAME/persona-simulator
cd persona-simulator
pip install -r requirements.txt
cp .env.example .env          # add your Anthropic API key
python run.py "Your idea here"
```

You bring your own [Anthropic API key](https://platform.claude.com/). A full run with
100 personas uses Claude Haiku and costs roughly **$0.05–0.10**.

## Options

```bash
python run.py "Your idea" --personas 30   # ask fewer personas (faster, cheaper)
python run.py "Your idea" --html          # also write report.html with every reaction
python run.py "Your idea" --set investors # pitch a panel of famous investors instead
```

Ideas can be written in any language — personas answer in the language of your idea.

## Investor mode 💼

Swap the crowd of consumers for a panel of well-known investors — Peter Thiel, Warren
Buffett, Naval Ravikant, Paul Graham, Marc Andreessen, Cathie Wood and more. Each one
judges your **startup** through their real, publicly documented investment philosophy and
returns **invest / pass / skeptical** in their own voice:

```bash
python run.py "An AI agent that files your taxes automatically" --set investors
```

> *Thiel:* "Taxes are a solved problem with an existing monopoly (Intuit) — there's no
> secret here, just another incremental feature in a perfectly competitive market."

It works in Visual Mode too — toggle **Investor Panel** in the top bar: the UI flips into
a dark **boardroom** where 14 investors sit in two curved rows facing you, each on a
spotlit podium with a nameplate. As verdicts stream in, each investor's speech bubble
shows the first words of their actual reasoning. The panel lives in
`personas_investors.json`; edit it to add your own dream investors.

## Visual Mode 🎬

Prefer to *watch* the room react? Launch the web app:

```bash
pip install -r requirements.txt
python server.py            # serves on http://127.0.0.1:8600
```

Open `http://127.0.0.1:8600` and hit **🎤 Take the stage** — the room dims and a pitch
overlay opens where you write your idea like you're actually standing in front of the
crowd (multi-line, example pitches included, `Cmd+Enter` to send). Then 100 figures light
up one by one as each persona makes up their mind — green for buy, amber for unsure, grey
for pass. A live tally counts the verdicts as they stream in. Click any figure to slide
open their full profile (OCEAN personality, values, pain points) and read exactly why
they decided the way they did.

When the last verdict lands, a **scoreboard** drops in: a 0–100 pitch score, the vote
split, and the most quotable reaction of the run ("— Naval Ravikant, AngelList").
Every run is saved to a **pitch history** rail at the bottom (stored locally in your
browser), so you can refine your pitch, re-run it, and click between versions to compare
how the room shifted — turning the toy into an actual iteration loop.

Under the hood it's the same engine as the CLI, streamed to the browser over
Server-Sent Events (FastAPI + vanilla JS, no build step).

There are two front-ends, both backed by the same SSE stream:
- **2D** (`/`) — an isometric "Habbo-style" room drawn with SVG + CSS.
- **3D** (`/3d.html`) — the same room in real WebGL via Three.js, with
  procedural low-poly characters you can orbit and zoom (no 3D assets, no
  build step — Three.js is loaded from a CDN import map).

## How it works

1. `personas.json` contains 100 pre-generated personas with name, age, country, job,
   income, OCEAN personality scores, values, pain points and buying behavior.
2. `run.py` sends your idea to every persona in parallel (`asyncio`, Claude Haiku,
   structured JSON output). Each persona stays in character and decides:
   **buy / ignore / skeptical** + a one-sentence reason.
3. Results are aggregated into a terminal report (and optionally HTML).

Want different personas? Run `python generate_personas.py` to regenerate the set
(one-time, uses Claude Opus).

## Limitations

AI personas are a simulation, not a market study. Treat the output as a brainstorming
partner that surfaces objections and angles you haven't considered — not as proof of
demand. Validate winners with real humans.

## License

MIT
