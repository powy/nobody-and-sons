# docs(reports): default models per role, per tool (research)

- **Task ID:** 2026-12-08-1500Z_models-per-role
- **Spec / slice:** none (docs/todo.md, "Research (user, 2026-12-08)")
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

Research made by the director run on 2026-12-08, from public web pages only (no account). Its recommendations are proposals, listed for the user to confirm; nothing in the factory's agents or settings changes in this PR.


Research date: 2026-12-08. Public web pages only. Every claim has a source number; the list is in section (d).

Labels used below:
- **Vendor**: the model's maker says so.
- **Independent**: a third party measured it.
- **Proxy**: API list price, used only to compare relative cost. Subscriptions are not billed per token.
- **Unverified**: I found it only in secondary sources, or nowhere.

---

## (a) Findings by tool

### 1. Claude Code (Anthropic)

#### Model lineup: the names given are correct

Anthropic's models overview lists four current models [1]. The IDs match the ones in the brief.

| Model | API ID | Positioning (vendor) [1] | Default effort on the API [1] | Default effort in Claude Code [2] |
|---|---|---|---|---|
| Fable 5.2 | `claude-fable-5-2` | Demanding reasoning, long-horizon agentic work | high | medium |
| Opus 5.5 | `claude-opus-5-5` | Long-running agentic coding and knowledge work | medium | medium |
| Sonnet 5.5 | `claude-sonnet-5-5` | Best mix of speed and intelligence | high | medium |
| Haiku 5.5 | `claude-haiku-5-5` | High-volume, latency-sensitive tasks | medium | medium |

- All four have a 1M-token context window and 128K max output [1].
- Release dates: Opus 5.5 on 2026-09-22 [5], Sonnet 5.5 on 2026-09-28 [7], Haiku 5.5 on 2026-10-07 [9], Fable 5.2 on 2026-11-09 [6].
- Anthropic's advice: "start with Claude Opus 5.5 for most workloads." Use Fable 5.2 for demanding or long-horizon work, or when Opus 5.5 at higher effort still falls short [1].
- Thinking is always on for Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable. Effort is the only control [3].

#### How to choose the model

- **Main session:** `/model`, `--model`, `ANTHROPIC_MODEL`, the `model` setting, or `ANTHROPIC_DEFAULT_MODEL` [2]. On Pro, Max and Ultra plans the default is Opus 5.5. No plan defaults to Fable [2].
- **Aliases** [2]:
  - `opus` → Opus 5.5
  - `sonnet` → Sonnet 5.5
  - `haiku` → Haiku 5.5
  - `fable` → Fable 5.2
  - `best` → the same model as `opus`
  - `opusplan` → Opus in plan mode, Sonnet when executing
  - `sonnet[1m]` and `opus[1m]` also exist
  - Aliases follow new releases. To pin a version, use the full ID or `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU,FABLE}_MODEL`.
- **Subagents** (`.claude/agents/*.md`) [3]:
  - The `model` frontmatter takes `sonnet`, `opus`, `haiku`, `fable`, a full ID, or `inherit`.
  - Precedence: the per-call `model` parameter, then the definition's `model`, then `CLAUDE_CODE_SUBAGENT_MODEL`, then the parent's model.
  - `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` makes every subagent use one model (v2.1.257 or later).
  - With no `model` field, a subagent runs on the parent's model.
- **Effort:**
  - Levels are `low`, `medium`, `high`, `xhigh` and `max` on every current model [2].
  - Set it with `/effort`, `--effort`, `effortLevel`, or `CLAUDE_CODE_EFFORT_LEVEL`. The environment variable has the highest priority [2].
  - Subagents can set `effort` in frontmatter, and `CLAUDE_CODE_SUBAGENT_EFFORT` exists [3].
  - Note: `CLAUDE_CODE_EFFORT_LEVEL` overrides a subagent's frontmatter effort [3]. Don't set it globally if per-role effort matters.
- **Read-only reviewers:** the `tools` frontmatter restricts tools. This repo's reviewer agents already use Read, Grep and Glob only.

#### Quota cost

- **Plans** (claude.com/pricing, no date shown) [10]:
  - Pro: $20.
  - **Max: $100, "5x Pro usage" every 5 hours and every week.**
  - Ultra: $200, "10x Pro usage every week". The 5-hour limit is removed for verified accounts.
  - The Ultra upgrade link still uses the slug `max_20x`. If the factory's plan is the former "Max 20x", it now appears to be called Ultra. **Unverified.**
- **Windows:** a rolling 5-hour window and a weekly window, shared across all models. "Switching models doesn't restore access" [11][4].
- **Per-model limits:**
  - **Fable has its own cap on Max: "up to half your weekly limit"** [10]. On some plans and seat tiers, Fable bills to usage credits instead [2].
  - Claude Code also has "You've hit your Opus limit" and "You've hit your Sonnet limit" messages. Each applies only to that model family [11]. The docs don't say which plans have these limits or how large they are. **Unverified for Max.** Check `/usage` on the account.
- **Relative rates:**
  - Anthropic publishes no numeric per-model consumption rate for plans.
  - The support article (updated 2026-10-27) says: "Opus costs several times more per turn than Sonnet, and Sonnet more than Haiku." It also says Opus "uses meaningfully more of your quota" [12].
- **Subagents count against the same limits (confirmed):**
  - "A subagent sends its own requests, which count toward the same [usage limits] as your main conversation" [3].
  - "The subagent's own requests still draw on your usage" [4].
  - `/usage` shows how much of the usage goes to subagents [4].
  - Agent teams use about 7x more tokens in plan mode [4].
- **API list price per 1M tokens, input / output (proxy)** [1][9]:

  | Model | Input | Output | Relative to Sonnet 5.5 |
  |---|---|---|---|
  | Fable 5.2 | $8 | $40 | 4x |
  | Opus 5.5 | $4 | $20 | 2x |
  | Sonnet 5.5 | $2 | $10 | 1x |
  | Haiku 5.5 | $0.10 | $0.50 | 1/20 (prompts up to 100K tokens) |

  Cost per task also depends on how many tokens a model uses:
  - Artificial Analysis measured Sonnet 5.5 at max effort using about 60% more output tokens than Opus 5.5 [8]. At max effort, the real gap is smaller than 2x.
  - Anthropic claims Fable 5.2 at high effort matched Opus 5.5 at max on FrontierCode 2.0 at about half the cost per task [6]. **Vendor.**

#### Quality

**Vendor results** (Anthropic launch pages, safeguards on):

| Benchmark | Fable 5.2 | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
|---|---|---|---|---|
| Terminal-Bench 4.0 | n/a | 66.4% (xhigh) [5] | 70.6% [7] | 39.2% [9] |
| FrontierCode 1.1 | n/a | 54.4% [5] | 52.1% (xhigh), 46.2% (max) [7] | 46.4% [9] |
| FrontierCode 2.0 | 49.1% (xhigh) [6] | 45.5% [6] | n/a | n/a |
| FrontierSWE v2 | 69.9% [6] | 62.3% [6] | n/a | n/a |
| CursorBench 4.0 | n/a | 57.8% [5] | 55.5% [7] | n/a |

- **SWE-bench Verified and SWE-bench Pro:** I found no Anthropic figure for any of the four models. Secondary sites quote numbers such as "Opus 5.5 SWE-bench 89.9%", but I couldn't trace them to Anthropic. **Unverified, not used.** OpenAI says it no longer evaluates SWE-bench Verified [27].

**Vendor guidance:**
- **Opus 5.5:**
  - Suits long, large jobs [5].
  - "Delegates to subagents more effectively and checks its own work" [5].
  - Customers report strong results at low effort for review and analysis [5].
  - In one customer's report, Opus 5.5 at its lowest effort caught more known bugs than Opus 5 at high effort, with fewer false alarms [5].
- **Sonnet 5.5:**
  - Best on "well-scoped everyday tasks, bug fixing" [7].
  - "Complements Opus 5.5 best at lower effort." One tester would let Opus set the architecture and Sonnet implement it [7].
  - Max effort can hurt scope-sensitive work. At max, it more often launched the multi-subagent review skill, which caused timeouts and out-of-scope edits [7].
- **Haiku 5.5:** suggested as a subagent paired with Opus or Sonnet. Not for complex agentic coding [9].
- **Fable 5.2:**
  - For the most open-ended work, and as an advisor or orchestrator of smaller models [6].
  - Anthropic still names Opus 5.5 the "daily driver" [6].
- **Claude Code support article** [12]:
  - Sonnet for most coding.
  - Opus for hard debugging, cross-cutting refactors, architecture, and "writing the plan itself".
  - Haiku for mechanical work.

**Independent results:**
- **Artificial Analysis, 2026-09-28** [8]:
  - Terminal-Bench 4.0: Sonnet 5.5 64%, Opus 5.5 60%.
  - Intelligence Index: Opus 5.5 58, Sonnet 5.5 56.
  - Hallucination rate: Opus 5.5 59%, Sonnet 5.5 47%.
- **Qodo code-review benchmark, 2026-10-12** [13]. 125 PRs, 703 known bugs, single reviewer:

  | Model | Effort | F1 | Precision | Recall | Cost per PR |
  |---|---|---|---|---|---|
  | Opus 5.5 | high | 56.8% | 60.2% | 53.7% | $1.00 |
  | Sonnet 5.5 | high | 54.9% | 54.7% | 55.1% | $0.73 |
  | Fable 5.1 | high | 53.5% | n/a | n/a | $2.31 |
  | Opus 5.5 | xhigh | 54.0% | n/a | n/a | n/a |

  - Opus 5.5 at xhigh scored below Opus 5.5 at high. "The best reasoning level is different for every model, and it has to be measured."
  - The article gives inconsistent Sonnet figures in different places.
  - Fable 5.2 and Haiku 5.5 were not tested.

### 2. OpenAI Codex (CLI, under ChatGPT plans)

#### Models available in Codex [14]

| Model | Vendor guidance | Surfaces |
|---|---|---|
| `gpt-6.2-astra` | "Demanding work across code, apps, or research" | App, CLI |
| `gpt-6.2-sol` | "Everyday coding and writing" | App, CLI |
| `gpt-6-astra` | Reasoning plus computer use | App, CLI, IDE |
| `gpt-6.1-sol` | Close to GPT-6 Astra at lower cost | App, CLI, IDE |
| `gpt-6.1-terra` | Fast and efficient | App, CLI |
| `gpt-6-luna` | "Most efficient, for focused, high-volume tasks" | App, CLI, IDE |

- GPT-6.2 Astra and Sol launched on 2026-11-17 [17].
- The docs name no fixed Codex default. Codex "uses a recommended model" [14].

#### How to choose the model

- **Main session:** `model = "..."` in `config.toml`, `codex -m <model>`, or `/model` in the CLI [14].
- **Effort levels:**
  - Light (shown as Low in the CLI), Medium, High, Extra High, Max, and Ultra [14].
  - Ultra uses subagents and must be turned on in settings. Luna goes up to Max only [14].
  - Vendor starting points: Luna at high, GPT-6 Astra at low, Sol and Astra at the client's default [14][16].
- **Subagents** [16]:
  - Custom agents are TOML files in `~/.codex/agents/` or `.codex/agents/`.
  - Required fields: `name`, `description`, `developer_instructions`. Optional: `model` and `model_reasoning_effort`.
  - Precedence: the explicit spawn value, then `[agents] default_subagent_model` / `default_subagent_reasoning_effort`, then the parent's values.
  - Built-in agents: `default`, `worker`, `explorer`.
  - Vendor advice: Sol "for everyday agents that plan, use tools, and check their work". Luna "for fast, narrowly scoped agents".
- **Read-only reviewers: a gap.**
  - "Custom agent instructions can ask an agent to avoid edits, but they don't create a separate read-only sandbox." Subagents inherit the parent's sandbox [16].
  - So reviewer and arbiter roles cannot be made read-only per agent. This matters for the factory's reviewer and arbiter design.
- **`review_model`:** a separate `config.toml` key sets the model used by `/review`. If unset, `/review` uses the session's model [18].

#### Quota cost

- **Plans** (pricing page, no date shown) [15]:
  - Plus: $20.
  - Pro: $100, $200 or $500 per month. "Pro plans currently have no five-hour limit."
  - "Weekly limits may also apply."
  - Local messages and cloud tasks share one allowance.
  - I found no official multiplier for each Pro tier compared with Plus. **Unverified.**
- **Relative per-model rates (official):** credits per 1M tokens at Standard speed, input / output [15]:

  | Model | Input | Output | Relative to GPT-6.2 Sol |
  |---|---|---|---|
  | GPT-6.2 Astra | 200 | 1,000 | 4x |
  | GPT-6.2 Sol | 50 | 250 | 1x |
  | GPT-6.1 Terra | 25 | 125 | 1/2 |
  | GPT-6 Luna | 2.5 | 12.5 | 1/20 |

  Local messages per 5 hours on Plus: Astra 6.2 gets 6–50, Sol 6.2 gets 17–180, Luna gets 350–3,000 [15]. Fast speed modes cost 2–2.5x; Ultrafast costs 6–8x [15].
- **Subagents:** "subagent workflows consume more tokens than comparable single-agent runs" [16]. The docs don't say outright that subagents draw on the plan allowance. It is implied, because all agent work shares one allowance [15]. **Not stated explicitly.**
- **API list price per 1M tokens, ≤272K context (proxy)** [19]:
  - GPT-6.2 Astra: $8 / $40
  - GPT-6.2 Sol: $2 / $10
  - GPT-6.1 Terra: $1 / $5
  - GPT-6 Luna: $0.10 / $0.50
  - The ratios are the same as the credit ratios above.

#### Quality

- **Vendor (OpenAI)** [17]:
  - On FrontierCode 2.0 at max, Sol is "within 0.5 points of Astra at about one-fifth the cost".
  - Astra is "better at implementing and testing complex changes in existing codebases".
  - No full coding table. No SWE-bench or Terminal-Bench 4.0 figure for GPT-6.2.
- **Anthropic's table, a competitor's view** [6]: GPT-6 Astra scored 42.8% on FrontierCode 2.0 and 65.5% on FrontierSWE v2.
- **Independent:**
  - Artificial Analysis Terminal-Bench 4.0 page: GPT-6.2 Astra (max) 64.1%, Gemini 4 Carbon (high) 65.2%, Kimi K3.1 Pro 67.2% (the top). Claude rows weren't visible on the fetched page [20].
  - Secondary reports put GPT-6.2 Astra at 62 on the Artificial Analysis Intelligence Index, against 65 for Fable 5.2. Its Coding Agent Index is 53 for Astra and 49 for Sol [21]. **Secondary.**
  - Qodo code review [13], older GPT-6 models:
    - GPT-6 Sol (medium): F1 48.7%, $0.18 per PR.
    - GPT-6 Astra (high): F1 46.6%.
    - GPT-6 Luna: F1 42.2%, precision 66.9%.
    - All are below Opus 5.5 and Sonnet 5.5. GPT-6.2 was not tested.

### 3. Google Antigravity

#### Models available [22]

- Gemini 4 Neon, Gemini 4 Carbon and Gemini 4 Hydrogen.
- Claude Sonnet 5.5 (Thinking) and Claude Opus 5.5 (Thinking).
- "Orchestrator", a planner–executor pair.
- Enterprise only: Argon, the 3.x Flash models and 3.1 Pro.
- Hydrogen is on every plan. Claude models need a paid, non-trial Google AI Pro plan or Ultra [22][23].

**Vendor guidance** [22]:
- Orchestrator is the "recommended default" for day-to-day development.
- Neon or Carbon when "every intermediate step needs maximum reasoning depth".
- Hydrogen for fast everyday tasks.

**Orchestrator** [22]:
- Planner: Neon (default), Carbon, or Claude Opus 5.5.
- Executor: Hydrogen (default), Neon, or Claude Sonnet 5.5.

**Thinking levels** [22]: Low, Medium (default) and High. Neon and Hydrogen add Extra (`xhigh` in the CLI).

#### How to choose the model

- **Main session:** the model selector, `/model`, or `--model`. `agy models` lists the IDs [22].
- **Custom subagents** [24]:
  - Markdown files with YAML frontmatter, in `.agents/agents/<name>.md` or `~/.gemini/config/agents/`.
  - **`model` accepts only `inherit`, `flash` or `pro`.** These are tiers, not model IDs.
  - The docs don't say which model each tier maps to, or whether a subagent can use Claude. **Unverified.**
  - The page documents no per-subagent thinking level.
- **Read-only reviewers:** `tools` is an explicit allowlist, so write tools can be left out. The docs describe no read-only mode. Their example auditor relies on prompt instructions [24].

#### Quota cost

- **Plans** [23][25][26]:
  - Free: weekly quota.
  - Google AI Pro ($20): 5-hour refresh up to a weekly limit.
  - Ultra $100: "5X worth of tokens" of Pro.
  - Ultra $200: "20X" of Pro. These multipliers come from a blog post dated 2026-05-19 [26] and may be out of date.
  - Paid plans can buy AI credits for usage past the quota.
- **Per-model rates (official mechanism):**
  - Gemini models share one pool "drawn down according to API pricing" [26].
  - "Non-Gemini models ... remain on a separate fixed rate limit" [26].
  - `/usage` shows a separate 5-hour and weekly limit per model group: Gemini, Claude and GPT [27b].
  - So within the Gemini pool, Hydrogen stretches about 2.7x further than Carbon (from API prices).
- **Subagents:** the docs don't say whether they count against the quota [24][25]. "Rate limits correlate with the amount of work done by the agent" [25]. They almost certainly count, but this is **not stated explicitly**.
- **Gemini API list price per 1M tokens (proxy)** [28]:
  - Neon: $3 / $15
  - Carbon: $4 / $20
  - Hydrogen: $1.50 / $7.50
  - Inside Antigravity, Claude models use their own fixed limit, not these prices.

#### Quality

- **Vendor (Google, Neon launch, 2026-11-18)** [29]:
  - Neon: Terminal-Bench 4.1 65.2%, FrontierCode 2.0 46.2% (high).
  - "#1" on the Artificial Analysis Coding Agent Index (58.6).
  - 32% cheaper per task than Carbon.
  - Can orchestrate parallel Hydrogen subagents.
  - No numbers for Carbon or Hydrogen in the text. The benchmark table is an image.
  - Secondary coverage notes that Neon's "#1" lead is 0.1 points [30].
- **Independent:**
  - Artificial Analysis Terminal-Bench 4.0: Gemini 4 Carbon (high) 65.2% [20].
  - SemiAnalysis GDPx via 9to5Google: Carbon "very close behind" Opus 5.5, at about $16 per task against $51 for Opus 5.5 [31].
  - Hydrogen: Terminal-Bench 4.0 53.5% and Intelligence Index 54, from aggregators [32]. **Unverified.**
  - No independent code-review result for Gemini 4. Qodo tested only Gemini 3.8 Flash: precision 71.0%, recall 35.1% [13].

---

## (b) Recommended defaults per role

**Assumptions** (all three tools):
- Quota is the constraint: a Claude Max plan ($100, 5x).
- Reviewers run often. The arbiter runs rarely, but its decisions replace a human's.
- "Effort" means each tool's own reasoning setting.

### Claude Code

| Role | Model (frontmatter) | Effort | Reason |
|---|---|---|---|
| Director | `opus` (Opus 5.5) | high | Anthropic's "daily driver". Strong at delegating and checking its own work. Fable costs 2x per token and is capped at half the weekly limit [1][5][6][10]. |
| Implementer | `sonnet` (Sonnet 5.5) | medium | Matches Opus on agentic coding (Terminal-Bench 4.0: vendor 70.6%, independent 64%) at half the token price. Anthropic suggests "Opus plans, Sonnet implements". Avoid max [7][8]. |
| Reviewer: correctness and spec | `opus` (Opus 5.5) | high | Highest F1 and precision in the only independent review benchmark. High beat xhigh there [13]. |
| Reviewer: design and readability | `sonnet` (Sonnet 5.5) | medium | Review F1 close to Opus at about 70% of the cost per PR. Judgment matters less than bug-finding here [7][13]. |
| Reviewer: risk | `opus` (Opus 5.5) | high | Security and data-safety findings need depth. Low volume, so the quota impact is small [5][13]. |
| Arbiter | `opus` (Opus 5.5) | high | Approves red tests in place of the human. Rare, high-stakes calls, worth the strongest everyday model [1][5]. |
| (Helpers: Explore, research) | `haiku` (Haiku 5.5) | medium | 1/20 of the Sonnet price. Anthropic suggests it as a subagent for Opus or Sonnet [9][4]. |

- Fable 5.2 is the escalation model: for the director on long migrations, or the arbiter on disputed calls.
- Don't make Fable the default while it can use up to half the weekly limit on Max [10].
- Don't set `CLAUDE_CODE_EFFORT_LEVEL` globally. It overrides each subagent's `effort` [3].

### OpenAI Codex

| Role | Model (`model` in the agent TOML) | Effort | Reason |
|---|---|---|---|
| Director | `gpt-6.2-sol` | high | OpenAI recommends Sol for agents "that plan, use tools, and check their work". Astra costs 4x the credits [15][16]. |
| Implementer | `gpt-6.2-sol` | medium | Within 0.5 points of Astra on FrontierCode 2.0 at about 1/5 the cost [17]. |
| Reviewer: correctness and spec | `gpt-6.2-sol` | medium | In the independent review test, Sol at medium beat Astra at high in F1 (on GPT-6) at about 1/9 of the cost per PR [13]. |
| Reviewer: design and readability | `gpt-6.2-sol` | low | Low-stakes judgment, so save credits. **No benchmark evidence for this role.** |
| Reviewer: risk | `gpt-6.2-sol` | high | Security needs depth. Escalate to Astra only if findings are missed. **No direct evidence.** |
| Arbiter | `gpt-6.2-astra` | low | Rare, high-stakes calls. Low is OpenAI's suggested starting effort for Astra, which keeps the 4x credit rate in check [14][16]. |
| (Helpers: explorer) | `gpt-6-luna` | high | 1/20 of the Sol credit rate. Vendor suggests it for narrowly scoped agents [15][16]. |

- Also set `review_model` if `/review` is used [18].
- Reviewer and arbiter agents cannot be sandboxed read-only per agent [16]. Run them in a read-only parent session, or enforce read-only some other way.

### Google Antigravity

| Role | Model | Thinking | Reason |
|---|---|---|---|
| Director | Gemini 4 Neon (main session) | high (default) | Google positions Neon as the high-judgment orchestrator of Hydrogen subagents. 32% cheaper per task than Carbon [22][29]. |
| Implementer | subagent `model: flash` (expected to be Hydrogen) | default | Hydrogen is Google's default executor. Lowest price in the shared Gemini pool [22][28]. **The tier-to-model mapping is unverified.** |
| Reviewer: correctness and spec | subagent `model: pro` | default | Higher tier for bug-finding. You cannot pick Claude or a thinking level per subagent [24]. |
| Reviewer: design and readability | subagent `model: flash` | default | Cheap pass. **No benchmark evidence.** |
| Reviewer: risk | subagent `model: pro` | default | Depth for security and data safety [24]. |
| Arbiter | subagent `model: pro` | default | Highest tier available to a subagent [24]. |

- As an alternative, use Orchestrator with Claude Opus 5.5 as planner and Sonnet 5.5 as executor.
- That spends the separate, fixed Claude limit instead of the Gemini pool [22][26].
- But Claude models can't be pinned per subagent. Claude Code is the better tool for that pairing.

---

## (c) Open points and uncertainties

1. **No published per-model plan rates for Claude.**
   - Anthropic says only "Opus costs several times more per turn than Sonnet" [12]. API prices suggest 2x [1].
   - Measure on our own runs with `/usage` and its subagent breakdown [4] before trusting either.
2. **Plan names and limits on the Claude side.**
   - The pricing page lists Max as $100 at 5x and Ultra as $200 at 10x weekly [10].
   - Confirm which plan the factory account is on.
   - Confirm whether Max has separate Opus or Sonnet weekly limits. The error messages exist [11], but the docs don't name the plans.
3. **Fable's place.**
   - Anthropic claims Fable 5.2 at high effort matches Opus 5.5 at max on FrontierCode 2.0 at half the cost per task [6]. That claim is vendor-only.
   - It could make Fable a good director, but the 50% weekly cap on Max [10] makes it risky as a default.
   - Worth a measured trial on one goal.
4. **SWE-bench Verified and Pro.** I found no first-party numbers for the current Claude, GPT-6.2 or Gemini 4 models. Vendors now report FrontierCode, Terminal-Bench 4.x and CursorBench instead. Comparisons across vendors use different harnesses and effort levels.
5. **Code review evidence is thin.**
   - There is one independent benchmark (Qodo) [13]. It tested older GPT-6 models, no Gemini 4, no Fable 5.2 and no Haiku 5.5, and its Sonnet figures are inconsistent.
   - There is no evidence at all for the "design and readability" and "risk" reviewer kinds. Those picks are reasoned, not measured.
6. **Safeguards may block risk reviews.** Opus 5.5 and Sonnet 5.5 have cyber and bio classifiers that can refuse requests [5][7]. A risk reviewer probing security issues may hit refusals. Watch for this.
7. **Codex:**
   - No per-agent read-only sandbox [16].
   - No official multiplier for each Pro tier [15].
   - Not stated that subagents count against the plan [16].
   - GPT-6.2 has no published Terminal-Bench 4.0 or SWE-bench score from OpenAI.
8. **Antigravity:**
   - Subagent tiers (`flash`, `pro`) aren't mapped to models.
   - No per-subagent thinking level.
   - The `/usage` page names a GPT model group that the models page doesn't list [22][27b].
   - Plan multipliers come from a May 2026 blog post [26].
   - Hydrogen and Carbon quality numbers are mostly from aggregators.
9. **Effort settings move.** Defaults differ between the API and the tools: Fable 5.2 defaults to high on the API and medium in Claude Code [1][2]. Max effort can be worse than xhigh or high [7][13]. Set effort explicitly in each agent file and re-check after each model release.
10. **Pin versions.** The aliases (`opus`, `sonnet`) move with new releases [2]. For reproducible factory runs, consider full IDs and upgrade on purpose.

---

## (d) Sources

Dates are the page's own date where one is shown. Otherwise, the date accessed: 2026-12-08.

1. Anthropic, Models overview. https://platform.claude.com/docs/en/about-claude/models/overview (accessed 2026-12-08)
2. Claude Code docs, Model configuration. https://code.claude.com/docs/en/model-config (accessed 2026-12-08)
3. Claude Code docs, Subagents. https://code.claude.com/docs/en/sub-agents (accessed 2026-12-08)
4. Claude Code docs, Manage costs effectively. https://code.claude.com/docs/en/costs (accessed 2026-12-08)
5. Anthropic, Claude Opus 5.5 announcement, 2026-09-22. https://www.anthropic.com/news/claude-opus-5-5
6. Anthropic, Claude Fable and Mythos 5.2 announcement, 2026-11-09 (edited 2026-11-11). https://www.anthropic.com/news/claude-fable-and-mythos-5-2
7. Anthropic, Claude Sonnet 5.5 page, 2026-09-28. https://www.anthropic.com/claude-sonnet-5-5
8. Artificial Analysis, Claude Sonnet 5.5 article, 2026-09-28. https://artificialanalysis.ai/articles/claude-sonnet-5-5
9. Anthropic, Claude Haiku 5.5 page, 2026-10-07. https://anthropic.com/claude-haiku-5-5
10. Anthropic, Plans and pricing. https://claude.com/pricing (no date shown; accessed 2026-12-08)
11. Claude Code docs, Errors, usage limits section. https://code.claude.com/docs/en/errors (accessed 2026-12-08)
12. Anthropic Help Center, Models, usage and limits in Claude Code, updated 2026-10-27. https://support.claude.com/en/articles/14552983
13. Qodo, "Which LLM should review your code?", 2026-10-12. https://www.qodo.ai/blog/which-llm-should-review-your-code/
14. OpenAI Codex docs, Models. https://learn.chatgpt.com/docs/models (redirect from developers.openai.com/codex/models; no date shown)
15. OpenAI Codex docs, Pricing. https://learn.chatgpt.com/docs/pricing (no date shown; accessed 2026-12-08)
16. OpenAI Codex docs, Subagents. https://learn.chatgpt.com/docs/agent-configuration/subagents (redirect from developers.openai.com/codex/subagents)
17. OpenAI, Introducing GPT-6.2 Astra and Sol, 2026-11-17 (date from 9to5Google coverage; the page shows only "2026"). https://openai.com/index/introducing-gpt-6-2-astra-sol
18. OpenAI Codex docs, Configuration reference and sample config (`review_model`). https://developers.openai.com/codex/config-reference (seen in search results only; not fetched)
19. OpenAI API pricing. https://developers.openai.com/api/docs/pricing (accessed 2026-12-08)
20. Artificial Analysis, Terminal-Bench 4.0 evaluation page. https://artificialanalysis.ai/evaluations/terminalbench-v4-0 (only the top 3 rows were visible; accessed 2026-12-08)
21. ForkLog, coverage of the GPT-6.2 launch. https://forklog.com/en/news/openai-launches-gpt-6-2-astra-and-sol (secondary)
22. Google Antigravity docs, Choose a model. https://antigravity.google/docs/models/ (no date shown)
23. Google Antigravity, Pricing. https://antigravity.google/pricing (no date shown)
24. Google Antigravity docs, Custom subagents. https://antigravity.google/docs/subagents/ (no date shown)
25. Google Antigravity docs, Plans. https://antigravity.google/docs/plans/ (no date shown)
26. Google Antigravity blog, Changes to Antigravity plans, 2026-05-19. https://antigravity.google/blog/changes-to-antigravity-plans/
27. OpenAI, Why we no longer evaluate SWE-bench Verified. https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/ (seen in search results only)
27b. Google Antigravity docs, Model quotas (/usage). https://antigravity.google/docs/cli/commands/usage/ (no date shown)
28. Google AI Studio, Gemini API pricing. https://aistudio.google.com/docs/pricing (redirect from ai.google.dev; no date shown)
29. Google, Introducing Gemini 4 Neon, 2026-11-18 (updated 2026-11-23). https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/
30. Search-result summaries of Neon coverage (Artificial Analysis rank caveat). https://letsdatascience.com/news/google-releases-gemini-4-neon-ranking-third-on-artificial-an-a84bb368 (secondary; not fetched)
31. 9to5Google, Gemini 4 Carbon benchmark, 2026-11-02. https://9to5google.com/2026/11/02/gemini-4-carbon-benchmark/
32. Aggregators on Gemini 4 Hydrogen (BenchLM, Zapier report, Artificial Analysis release page). https://artificialanalysis.ai/models/releases/gemini-4-hydrogen, https://zapier.com/benchmarks/gemini-hydrogen-4-report (secondary; search results only)
