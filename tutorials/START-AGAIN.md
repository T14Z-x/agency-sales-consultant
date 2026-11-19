# Start Again — Build the AI Sales Consultant (Easy Guide)

You will build a **website chat with an AI sales consultant**. A visitor types about their business, the AI asks helpful questions, and every message is saved in a database.

You don't write the code. An **AI coding agent** in your IDE writes it. You give it instructions and check the results.

---

## Step 1 — Get the files

| What | Link |
|---|---|
| **Starter zip** (docs and rules, no code) | [Download zip](https://drive.google.com/file/d/1AH6OBhJl_e49ONkcYErtKXWMWWBMDs-x/view?usp=drive_link) |
| **Tutorial A: From Scratch** (step by step, explained) | [Open document](https://docs.google.com/document/d/1Z8qNiUMLfSRUBo0oitIU8xZFOKhism6jUPRm-JL3DIQ/edit?usp=sharing) |
| **Tutorial B: Master Prompt** (one prompt, the agent builds in stages) | [Open document](https://docs.google.com/document/d/1NHrSEOBTyvAQLMXSN0NAJbROlpKuiYuu1bzkt5Qr6MU/edit?usp=sharing) |

## Step 2 — Choose your path

| | Tutorial A: From Scratch | Tutorial B: Master Prompt |
|---|---|---|
| For | Beginners, or anyone who wants to learn | People who want it done fast |
| How | 11 small steps, one prompt each | 1 big prompt, 8 stages |
| Effort | You check every step | You say "next" after each stage |
| If it breaks | Easy to find the step | Switch to Tutorial A |

**Not sure? Pick Tutorial A.**

## Step 3 — Install the tools

Run each check command in a terminal. If it fails, install the tool.

| Tool | Check command | Version | Download |
|---|---|---|---|
| Git | `git --version` | any | https://git-scm.com |
| Python | `python3 --version` | 3.12 or newer | https://python.org |
| Node.js | `node --version` | 20.19.x | https://nodejs.org (or use `nvm`) |
| Docker Desktop | `docker compose version` | any recent | https://docker.com |
| IDE with an AI agent | | | VS Code + GitHub Copilot, Antigravity, or Cursor |

## Step 4 — Get a Gemini API key

1. Go to https://aistudio.google.com/apikey and sign in.
2. Create a key and copy it.
3. **Keep it secret.** Do not paste it into the AI chat, into code, or into Git. You will put it in a file called `.env` later.

## Step 5 — Open the project in your IDE

1. Unzip the starter zip. You get a folder.
2. In your IDE: **File → Open Folder**, then choose that folder.
3. Open the **terminal** (View → Terminal). Run `ls`. You should see `AGENTS.md` and `docs`.
4. Open the **AI agent chat** and switch it to **Agent mode**. Agent mode lets it create files and run commands.

## Step 6 — Build

1. Open your chosen tutorial (A or B) from the links in Step 1.
2. Copy the prompts from the tutorial into the AI chat.
3. After each step or stage, run its **checkpoint** and make sure it passes before you move on.
4. When the tutorial tells you to create `.env`, run this yourself:
   ```bash
   cp .env.example .env
   ```
   Open `.env` and paste your key after `LLM_API_KEY=`.

## Step 7 — Check it works

Open **two terminals**, with Docker running.

**Terminal 1 — API**
```bash
source .venv/bin/activate        # Windows: .venv\Scripts\activate
cd backend
uvicorn app.main:app --reload
```

**Terminal 2 — Website**
```bash
cd frontend
npm run dev
```

Open http://localhost:3000 and try:
- [ ] "I run a bakery and need more online orders." The AI replies with **one** question.
- [ ] "How much does it cost?" The AI does **not** give a price.
- [ ] Switch the language to Bangla and send a message. The reply is in Bangla.
- [ ] Click **New Chat**. The chat clears.
- [ ] Run the tests: `cd backend && python -m pytest -q`. All pass.

If all of these work, you built it.

---

## Rules (please read)

1. **Never share your API key or upload `.env`.**
2. **Use fake data only.** For example, "I run a bakery". No real customer details.
3. **Don't trust "tests passed".** Ask the agent to show the real output, and run the tests yourself.
4. **Reject invented facts.** The AI must never make up prices, delivery dates, guarantees or services. If the agent adds them, say no. The rules are in `AGENTS.md`.
5. **Do one step at a time.** Don't continue if a checkpoint fails.
6. This is a **prototype**, not ready for real customers. It has no login, no rate limits, no privacy review and no human handoff yet.

## If something goes wrong

Paste this into the AI chat, filling in the brackets:

```text
Step [N] failed. Command: [command]. Full error output: [paste everything]. Read AGENTS.md first. Find the root cause, fix it with the smallest change, re-run the checkpoint and show the real output. Do not skip or delete tests.
```

**Quick fixes**

| Problem | Fix |
|---|---|
| Docker permission or not running | Open Docker Desktop and wait until it is running |
| Port 5432 already in use | Stop the other Postgres, or ask the agent to change the port |
| `ModuleNotFoundError: app` | Run `pytest` from inside the `backend` folder |
| "AI service is not configured" | `LLM_API_KEY` is empty in `.env`; fix it and restart the API |
| Gemini timeout | Change `LLM_MODEL` in `.env` to another model your key supports |
| CORS error in browser | Open the site at exactly `http://localhost:3000` |
| Old behavior after changes | Stop old servers (`Ctrl+C`) and start them again |

Still stuck? Ask **[YOUR NAME / CONTACT]**.

## What you'll have at the end

- A chat page at http://localhost:3000
- An API at http://localhost:8000 (try http://localhost:8000/docs)
- PostgreSQL in Docker that remembers your chats
- Passing automated tests

**What's next:** open `docs/14-development-roadmap.md` in the project. It covers the next features: customer profiles, an approved service catalogue, recommendations, an operator view, human handoff and security.
