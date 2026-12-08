# Question schema

Every question, from every source, must match this schema. `src/server/questions/verify.ts` checks it when the bank loads and on import. A question that fails is **rejected with reasons** (shown on the admin page). It is never auto-fixed.

A file can be a bare array `[ ... ]` or `{ "questions": [ ... ] }`.

## Multiple choice

```json
{
  "id": "chem-symbol-fe",
  "type": "mcq",
  "prompt": "What is the chemical symbol for iron?",
  "choices": ["Fe", "Ir", "In", "I"],
  "answerIndex": 0,
  "subject": "Science",
  "topic": "Elements",
  "curriculum": "KS3 Chemistry",
  "difficulty": 1,
  "source": { "name": "School KS3 Chemistry quiz bank", "url": "https://example.org/lesson", "reference": "Unit 2, quiz 1" },
  "verified": { "by": "Ms Rahman", "at": "2026-12-08" },
  "explanation": "Fe comes from the Latin name, ferrum."
}
```

Choices are shuffled for every player, so you can always put the right answer first.

## Short answer

```json
{
  "id": "phys-work-1",
  "type": "short",
  "prompt": "A force of 10 N acts over 3 m. How much work is done, in joules?",
  "numeric": { "value": 30, "tolerance": 0 },
  "acceptedAnswers": ["30", "30 J"],
  "subject": "Science", "topic": "Forces", "curriculum": "KS3 Physics", "difficulty": 2,
  "source": { "name": "Teacher worksheet" },
  "verified": { "by": "Mr Lee", "at": "2026-12-08" }
}
```

Short answers are compared after lowercasing, unifying unicode (`H₂O` = `h2o`), dropping punctuation (decimal points between digits are kept) and collapsing spaces. Give every spelling you accept in `acceptedAnswers`. Use `numeric` for numbers.

## Fields

| Field | Required | Rules |
|---|---|---|
| `id` | yes | 1–64 chars: letters, digits, `_ . -`. Unique in its source |
| `type` | yes | `"mcq"` or `"short"` |
| `prompt` | yes | 5–500 chars |
| `choices` | mcq | 2–6 unique strings |
| `answerIndex` | mcq | index into `choices` |
| `acceptedAnswers` / `numeric` | short | at least one of them |
| `subject`, `topic`, `curriculum` | yes | max 80 chars. The admin filters by curriculum and subject |
| `difficulty` | yes | 1 easy, 2 medium, 3 hard. Sets the reward |
| `source.name` | yes | where the question came from |
| `source.url` | no | must be http(s) |
| `source.reference` | no | page, unit or item number |
| `verified.by` / `verified.at` | yes | who checked the answer, and an ISO date. **Unverified questions are never served** |
| `explanation` | no | shown after a wrong answer, max 400 chars |

## Adding a new source

1. **A JSON file in the repo:** put it in `questions/` and add `{ "id", "kind": "bank", "name", "file" }` to `config/sources.json`.
2. **An approved API that already serves this schema:** add `{ "kind": "http", "url": "https://..." }`. Only https is allowed.
3. **A site with its own format:** copy `src/server/questions/sources/HttpBankSource.ts` and convert its fields in `load()`. Do not scrape pages and guess answers. If there is no structured export, have a teacher put the questions into this schema and import them on the admin page.
