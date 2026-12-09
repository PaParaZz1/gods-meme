# Prompt sources and adaptations

The two files in `legacy/` are verbatim copies from the self-hosted backend at `/home/i-niuyazhe/code/meme/MemeGenerator/prompt/`:

| Original file | Current use | Appended requirements |
| --- | --- | --- |
| `generate_qa.txt` | Clarifying question and answer choices | `question-requirements.txt`: exactly four options, mobile length limits, JSON contract |
| `generate_meme.txt` | Caption generation and regeneration | `meme-requirements.txt`: two image variants, coordinate/character limits, actual region count, caption-only JSON, modification semantics |
| `generate_meme.txt` | Optional code-drawn template candidates | `code-template-requirements.txt`: original visual storytelling, constrained geometry JSON, two preview captions, central illustration and reserved caption bands |

`lib/server/prompts.ts` loads the legacy file followed by the requirements file. `lib/server/ai.ts` appends the shared English/JSON rules. User keywords, tags, question/answer, and generation metadata remain in the user message as JSON, with the two images attached for caption generation.

The original question JSON uses `options`. The backend preserves that model contract and maps it to `option` in the existing frontend response. The original 20-word question and three-word option limits are validated alongside the new 16-character option limit.

The full legacy meme framework remains intact, including its creative phases, examples, and setup/punchline guidance. The appended API contract overrides the prose output instructions and default two-fragment count, returning only one caption per actual region. The emotion-interpretation note and add/minus wording from the legacy Python pipeline are retained in the requirements file.

Small regions take priority over the example sentence lengths: the model uses a single short word for tiny regions and leaves a margin below larger regions' character limits. If validation fails, the single retry includes the original model response and the failing field/constraint (for captions, the exact region, character limit, and returned length), so the model can correct that response.

Scene/theme recommendation originally used a classifier, and template matching used similarity scoring. Those stages had no equivalent generative prompt; their current API prompts remain in `lib/server/api.ts` and `lib/server/service.ts`. The unused sentence-construction prompt and the old text-splitting/location prompts are not called by the current UI: region IDs already bind each generated caption to a box.

To adjust future UI/API constraints, edit the requirements files. Changes to files in `legacy/` should be deliberate changes to the original creative instructions. Rebuild and restart the production server after editing prompt files.
