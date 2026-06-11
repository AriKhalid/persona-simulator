"""Persona Simulator — pitch your idea to 100 AI personas.

Usage:
    python run.py "An app that reminds you to drink water"
    python run.py "My idea" --personas 30 --html
"""

import argparse
import asyncio
import json
import os
import sys
import time
from collections import Counter

from anthropic import AsyncAnthropic, APIError
from dotenv import load_dotenv

load_dotenv()

MODEL = "claude-haiku-4-5"
MAX_CONCURRENT = 8  # conservative default so tier-1 API keys don't hit rate limits

DECISION_SCHEMA = {
    "type": "object",
    "properties": {
        "decision": {"type": "string", "enum": ["buy", "ignore", "skeptical"]},
        "reason": {"type": "string"},
    },
    "required": ["decision", "reason"],
    "additionalProperties": False,
}

# Decision enum stays buy/ignore/skeptical so colors and counts are shared; the
# labels below are swapped per set (consumers buy, investors invest).
EMOJI = {"buy": "✅", "ignore": "❌", "skeptical": "🤔"}
LABELS = {
    "consumers": {"buy": "Would buy", "ignore": "Would ignore", "skeptical": "Skeptical"},
    "investors": {"buy": "Would invest", "ignore": "Pass", "skeptical": "Skeptical"},
}

SETS = {
    "consumers": "personas.json",
    "investors": "personas_investors.json",
}


def consumer_system_prompt(p: dict) -> str:
    o = p["ocean"]
    return (
        "You are role-playing a consumer persona reacting to a product/business idea. "
        "Stay fully in character and judge ONLY from this persona's perspective — "
        "their income, values, pain points and personality. Be honest: most real "
        "people ignore most products.\n\n"
        f"Persona: {p['name']}, {p['age']}, {p['gender']}, {p['country']}. "
        f"Job: {p['job']}. Income: ${p['income_usd_per_year']:,}/year.\n"
        f"Personality (OCEAN 0-100): openness {o['openness']}, "
        f"conscientiousness {o['conscientiousness']}, extraversion {o['extraversion']}, "
        f"agreeableness {o['agreeableness']}, neuroticism {o['neuroticism']}.\n"
        f"Values: {', '.join(p['values'])}.\n"
        f"Pain points: {', '.join(p['pain_points'])}.\n"
        f"Buying behavior: {p['buying_behavior']}\n\n"
        "Decide: buy (would pay for this), ignore (not relevant to me), or skeptical "
        "(interested but has doubts). Give a one-sentence reason in the same language "
        "as the idea."
    )


def investor_system_prompt(p: dict) -> str:
    return (
        f"You ARE {p['name']}, {p['role']} at {p['firm']}. Evaluate the startup/business "
        "idea below exactly as you publicly would, using your real, well-known investment "
        "philosophy. Stay fully in character and in your own voice. Be honest and "
        "contrarian where you genuinely would be — most pitches get a pass.\n\n"
        f"Your thesis: {p['thesis']}\n"
        f"You invest when: {p['looks_for']}\n"
        f"You pass when: {p['passes_when']}\n"
        f"Your voice: {p['voice']}\n\n"
        "Decide using these exact JSON values: \"buy\" = you would invest, "
        "\"ignore\" = you pass, \"skeptical\" = interested but with serious doubts. "
        "Give one sharp sentence of reasoning in your own style, in the same language "
        "as the idea."
    )


def system_prompt_for(persona: dict, mode: str) -> str:
    return investor_system_prompt(persona) if mode == "investors" else consumer_system_prompt(persona)


def load_personas(mode: str) -> list[dict]:
    path = os.path.join(os.path.dirname(__file__), SETS[mode])
    with open(path) as f:
        return json.load(f)


async def ask_persona(
    client: AsyncAnthropic, sem: asyncio.Semaphore, persona: dict, idea: str,
    mode: str = "consumers"
) -> dict | None:
    async with sem:
        try:
            response = await client.messages.create(
                model=MODEL,
                max_tokens=300,
                system=system_prompt_for(persona, mode),
                output_config={"format": {"type": "json_schema", "schema": DECISION_SCHEMA}},
                messages=[{"role": "user", "content": f"The idea: {idea}"}],
            )
        except APIError as e:
            print(f"  [warn] persona {persona['id']} failed: {e.__class__.__name__}", file=sys.stderr)
            return None
        text = "".join(b.text for b in response.content if b.type == "text")
        result = json.loads(text)
        result["persona"] = persona
        return result


def print_report(idea: str, results: list[dict], failed: int, elapsed: float,
                 mode: str = "consumers") -> None:
    label = LABELS[mode]
    total = len(results)
    counts = Counter(r["decision"] for r in results)
    who = "investors" if mode == "investors" else "personas"
    print(f'\nIdea: "{idea}"')
    print(f"{total} {who} responded ({elapsed:.0f}s)"
          + (f", {failed} failed" if failed else ""))
    print("=" * 60)
    for key in ("buy", "ignore", "skeptical"):
        n = counts.get(key, 0)
        pct = 100 * n / total if total else 0
        bar = "█" * round(pct / 2.5)
        print(f"{EMOJI[key]} {label[key]:<13} {n:>3} ({pct:4.1f}%)  {bar}")
    print("=" * 60)

    objections = "Top concerns" if mode == "investors" else "Why people ignore it"
    for key, title in (("skeptical", "Top objections"), ("ignore", objections),
                       ("buy", "Top reasons in favor")):
        reasons = [r["reason"] for r in results if r["decision"] == key]
        if reasons:
            print(f"\n{title}:")
            for reason in reasons[:5]:
                print(f"  - {reason}")


def write_html(idea: str, results: list[dict], path: str, mode: str = "consumers") -> None:
    label = LABELS[mode]
    counts = Counter(r["decision"] for r in results)
    total = len(results)

    def who(p: dict) -> str:
        if mode == "investors":
            return f"{p['name']}<br><small>{p['role']}, {p['firm']}</small>"
        return f"{p['name']}, {p['age']}, {p['country']}<br><small>{p['job']}</small>"

    rows = "\n".join(
        f"<tr><td>{EMOJI[r['decision']]}</td>"
        f"<td>{who(r['persona'])}</td>"
        f"<td>{r['reason']}</td></tr>"
        for r in results
    )
    summary = " · ".join(
        f"{EMOJI[k]} {label[k]}: {counts.get(k, 0)} ({100 * counts.get(k, 0) / total:.0f}%)"
        for k in ("buy", "ignore", "skeptical")
    )
    html = f"""<!doctype html><html><head><meta charset="utf-8">
<title>Persona Simulator Report</title>
<style>
 body{{font-family:system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#222}}
 table{{border-collapse:collapse;width:100%}}
 td,th{{border-bottom:1px solid #ddd;padding:.5rem;text-align:left;vertical-align:top}}
 .summary{{font-size:1.1rem;background:#f6f6f6;padding:1rem;border-radius:8px}}
</style></head><body>
<h1>Persona Simulator</h1>
<p><strong>Idea:</strong> {idea}</p>
<p class="summary">{summary}</p>
<table><tr><th></th><th>Persona</th><th>Reaction</th></tr>{rows}</table>
</body></html>"""
    with open(path, "w") as f:
        f.write(html)
    print(f"\nHTML report: {path}")


async def main() -> None:
    parser = argparse.ArgumentParser(description="Pitch your idea to 100 AI personas.")
    parser.add_argument("idea", help="Your product/business idea")
    parser.add_argument("--set", dest="mode", choices=list(SETS), default="consumers",
                        help="Which panel to pitch: consumers (100 people) or investors")
    parser.add_argument("--personas", type=int, default=100,
                        help="How many to ask (default: 100, or the whole investor panel)")
    parser.add_argument("--html", action="store_true", help="Also write report.html")
    args = parser.parse_args()

    if not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("Error: ANTHROPIC_API_KEY not set. Copy .env.example to .env and add your key.")

    mode = args.mode
    personas = load_personas(mode)[: args.personas]

    who = "investors" if mode == "investors" else "personas"
    print(f"Asking {len(personas)} {who} about your idea...")
    start = time.monotonic()
    client = AsyncAnthropic(max_retries=5)
    sem = asyncio.Semaphore(MAX_CONCURRENT)
    raw = await asyncio.gather(*(ask_persona(client, sem, p, args.idea, mode) for p in personas))
    results = [r for r in raw if r is not None]

    # Second pass for rate-limited personas: wait for the limit window, go slower.
    failed = [p for p, r in zip(personas, raw) if r is None]
    if failed:
        print(f"Retrying {len(failed)} rate-limited {who} in 30s...")
        await asyncio.sleep(30)
        slow_sem = asyncio.Semaphore(3)
        retry = await asyncio.gather(*(ask_persona(client, slow_sem, p, args.idea, mode) for p in failed))
        results += [r for r in retry if r is not None]
    elapsed = time.monotonic() - start

    if not results:
        sys.exit("All requests failed — check your API key and network.")

    print_report(args.idea, results, len(personas) - len(results), elapsed, mode)
    if args.html:
        write_html(args.idea, results, os.path.join(os.path.dirname(__file__), "report.html"), mode)


if __name__ == "__main__":
    asyncio.run(main())
