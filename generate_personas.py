"""One-time script: generates personas.json with 100 diverse personas.

Run once, commit the result, never touch again:
    python generate_personas.py
"""

import asyncio
import json
import os

from anthropic import AsyncAnthropic
from dotenv import load_dotenv

load_dotenv()

MODEL = "claude-opus-4-8"  # one-time generation, quality over cost
BATCHES = 4
PER_BATCH = 25

REGION_HINTS = [
    "North America and Western Europe",
    "Asia (East, South, Southeast) and Oceania",
    "Latin America, Africa and the Middle East",
    "Eastern Europe, Central Asia and a global remote-work mix",
]

SCHEMA = {
    "type": "object",
    "properties": {
        "personas": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "age": {"type": "integer"},
                    "gender": {"type": "string"},
                    "country": {"type": "string"},
                    "job": {"type": "string"},
                    "income_usd_per_year": {"type": "integer"},
                    "ocean": {
                        "type": "object",
                        "properties": {
                            "openness": {"type": "integer"},
                            "conscientiousness": {"type": "integer"},
                            "extraversion": {"type": "integer"},
                            "agreeableness": {"type": "integer"},
                            "neuroticism": {"type": "integer"},
                        },
                        "required": [
                            "openness",
                            "conscientiousness",
                            "extraversion",
                            "agreeableness",
                            "neuroticism",
                        ],
                        "additionalProperties": False,
                    },
                    "values": {"type": "array", "items": {"type": "string"}},
                    "pain_points": {"type": "array", "items": {"type": "string"}},
                    "buying_behavior": {"type": "string"},
                },
                "required": [
                    "name",
                    "age",
                    "gender",
                    "country",
                    "job",
                    "income_usd_per_year",
                    "ocean",
                    "values",
                    "pain_points",
                    "buying_behavior",
                ],
                "additionalProperties": False,
            },
        }
    },
    "required": ["personas"],
    "additionalProperties": False,
}


async def generate_batch(client: AsyncAnthropic, batch_idx: int) -> list[dict]:
    prompt = (
        f"Generate {PER_BATCH} diverse, realistic consumer personas, primarily from "
        f"{REGION_HINTS[batch_idx]}. Spread ages 16-75, all income levels from low to high, "
        "a wide mix of jobs (students, blue-collar, office, freelancers, retirees, "
        "unemployed, executives). OCEAN scores are 0-100 and must vary strongly between "
        "personas. Each persona has exactly 3 values, 3 pain points, and a one-sentence "
        "buying_behavior describing how they make purchase decisions."
    )
    async with client.messages.stream(
        model=MODEL,
        max_tokens=32000,
        thinking={"type": "adaptive"},
        output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
        messages=[{"role": "user", "content": prompt}],
    ) as stream:
        message = await stream.get_final_message()
    text = "".join(b.text for b in message.content if b.type == "text")
    personas = json.loads(text)["personas"]
    print(f"Batch {batch_idx + 1}/{BATCHES}: {len(personas)} personas")
    return personas


async def main() -> None:
    client = AsyncAnthropic()
    batches = await asyncio.gather(*(generate_batch(client, i) for i in range(BATCHES)))
    personas = [p for batch in batches for p in batch]
    for i, p in enumerate(personas):
        p["id"] = i + 1
    out = os.path.join(os.path.dirname(__file__), "personas.json")
    with open(out, "w") as f:
        json.dump(personas, f, indent=2, ensure_ascii=False)
    print(f"Wrote {len(personas)} personas to {out}")


if __name__ == "__main__":
    asyncio.run(main())
