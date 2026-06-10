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

EMOJI = {"buy": "✅", "ignore": "❌", "skeptical": "🤔"}
LABEL = {"buy": "Would buy", "ignore": "Would ignore", "skeptical": "Skeptical"}


def persona_system_prompt(p: dict) -> str:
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


async def ask_persona(
    client: AsyncAnthropic, sem: asyncio.Semaphore, persona: dict, idea: str
) -> dict | None:
    async with sem:
        try:
            response = await client.messages.create(
                model=MODEL,
                max_tokens=300,
                system=persona_system_prompt(persona),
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


def print_report(idea: str, results: list[dict], failed: int, elapsed: float) -> None:
    total = len(results)
    counts = Counter(r["decision"] for r in results)
    print(f'\nIdea: "{idea}"')
    print(f"{total} personas responded ({elapsed:.0f}s)"
          + (f", {failed} failed" if failed else ""))
    print("=" * 60)
    for key in ("buy", "ignore", "skeptical"):
        n = counts.get(key, 0)
        pct = 100 * n / total if total else 0
        bar = "█" * round(pct / 2.5)
        print(f"{EMOJI[key]} {LABEL[key]:<13} {n:>3} ({pct:4.1f}%)  {bar}")
    print("=" * 60)

    for key, title in (("skeptical", "Top objections"), ("ignore", "Why people ignore it"),
                       ("buy", "Top buying reasons")):
        reasons = [r["reason"] for r in results if r["decision"] == key]
        if reasons:
            print(f"\n{title}:")
            for reason in reasons[:5]:
                print(f"  - {reason}")


def write_html(idea: str, results: list[dict], path: str) -> None:
    counts = Counter(r["decision"] for r in results)
    total = len(results)
    rows = "\n".join(
        f"<tr><td>{EMOJI[r['decision']]}</td>"
        f"<td>{r['persona']['name']}, {r['persona']['age']}, {r['persona']['country']}<br>"
        f"<small>{r['persona']['job']}</small></td>"
        f"<td>{r['reason']}</td></tr>"
        for r in results
    )
    summary = " · ".join(
        f"{EMOJI[k]} {LABEL[k]}: {counts.get(k, 0)} ({100 * counts.get(k, 0) / total:.0f}%)"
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
    parser.add_argument("--personas", type=int, default=100,
                        help="How many personas to ask (default: 100)")
    parser.add_argument("--html", action="store_true", help="Also write report.html")
    args = parser.parse_args()

    if not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit("Error: ANTHROPIC_API_KEY not set. Copy .env.example to .env and add your key.")

    personas_path = os.path.join(os.path.dirname(__file__), "personas.json")
    with open(personas_path) as f:
        personas = json.load(f)[: args.personas]

    print(f"Asking {len(personas)} personas about your idea...")
    start = time.monotonic()
    client = AsyncAnthropic(max_retries=5)
    sem = asyncio.Semaphore(MAX_CONCURRENT)
    raw = await asyncio.gather(*(ask_persona(client, sem, p, args.idea) for p in personas))
    results = [r for r in raw if r is not None]

    # Second pass for rate-limited personas: wait for the limit window, go slower.
    failed = [p for p, r in zip(personas, raw) if r is None]
    if failed:
        print(f"Retrying {len(failed)} rate-limited personas in 30s...")
        await asyncio.sleep(30)
        slow_sem = asyncio.Semaphore(3)
        retry = await asyncio.gather(*(ask_persona(client, slow_sem, p, args.idea) for p in failed))
        results += [r for r in retry if r is not None]
    elapsed = time.monotonic() - start

    if not results:
        sys.exit("All requests failed — check your API key and network.")

    print_report(args.idea, results, len(personas) - len(results), elapsed)
    if args.html:
        write_html(args.idea, results, os.path.join(os.path.dirname(__file__), "report.html"))


if __name__ == "__main__":
    asyncio.run(main())
