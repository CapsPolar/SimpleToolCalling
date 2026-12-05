# FaceOffAgents example

FaceOffAgents runs two agents against the configured chat API:

- The **executor** begins by explaining its understanding and plan. It does not use tools or start the work until the **verifier** agrees.
- The **verifier** is a conversational thought partner, not a per-tool reviewer. It brings a different perspective, points out overlooked assumptions, and answers the executor's questions with its best recommendation.

Enter one initial task when prompted. After that, the agents talk to each other continuously: the executor completes its tool-use cycle, and only its final response (the response with no further tool calls) is sent to the verifier as a user message. Tool-call and tool-result messages stay in the executor's own conversation. Each verifier response is sent back to the executor as a user message. There are no further user prompts; press Ctrl+C to stop the conversation.

The verifier has its own system prompt and ongoing conversation, and has no tools. Both agents have their own `ChunkCompactor` to summarize their respective histories when the model context limit is reached. The agents communicate in ordinary language: there is no special agreement marker, structured review response, or per-tool approval check. The executor is prompted to interpret the verifier's response and proceed only when it understands that the verifier agrees with the plan. Both agents use the same configured model and endpoint by default; change the API setup in `src/main.js` if you want to configure them differently.

## Run

Start a compatible Llama.cpp server, then run:

```sh
npm --prefix examples/FaceOffAgents start
```

The example uses the read-only tools in the repository's `tools.js` (`check_time` and `read_text_file`). Start it from the example directory or use `npm --prefix` so file reads remain scoped to the example project.

## Example prompt

- "Read README.md and tell me what this example does."
