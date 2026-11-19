# Assistant Prompt Presets (`prompts/`)

The backend loads the assistant's system and language instructions directly from the `.md` files in this folder based on `LLM_PROMPT_STYLE` in `.env`:

| File | `LLM_PROMPT_STYLE` value | Description |
|---|---|---|
| [`human.md`](human.md) | `human` *(default)* | Warm, sharp senior website consultant tone; everyday spoken Bangla & Banglish; no unprompted AI filler or internal system disclaimers. |
| [`classic.md`](classic.md) | `classic` | Original strict AI tone from Milestone 1–2. |

## How to switch or edit

1. **Edit a tone live:** Modify `prompts/human.md` (or `prompts/classic.md`) and save. The backend reads the file on each request, so your next chat message uses the updated text immediately without restarting `uvicorn`.
2. **Switch between `human` and `classic`:** Set `LLM_PROMPT_STYLE=human` or `LLM_PROMPT_STYLE=classic` in `.env` and restart `uvicorn`.
3. **Create a new preset:** Add `prompts/<name>.md` (using lowercase letters, numbers, `-`, or `_`) and set `LLM_PROMPT_STYLE=<name>` in `.env`.

## File structure

Each prompt file has:
- Main `# System Instruction` text at the top.
- Optional language sections:
  - `## Language: auto`
  - `## Language: en`
  - `## Language: bn`

(If a custom file omits the `## Language:` headings, the default language instructions from `human.md` are used.)
